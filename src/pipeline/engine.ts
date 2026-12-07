// The engine (§6.3.5, §6.3.12): what follows the runs in a process. At every look it drives the run
// it follows, beats for it, and looks at the limit of its step. Following nothing, it takes up what a
// gone owner left (R10), answers the gates the operator ended by hand, and claims the oldest queued
// run (R2) once that run's pipeline is checked with the registered steps (§6.3.11). At the end of a
// look it calls the hooks, from the event log.
//
// A look is short. It never waits for the work of a stage: a tick is waited for by looking again,
// and the code of a step reports its return, which makes the engine look at once.
import { addEvent, ConfigError, execute, iso, Refusal, tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { checkedPipeline } from "./config.ts";
import { runHooks } from "./hooks.ts";
import { changeRun, commit, newestEventId, runById, runsIn, said, stagesIn, transient } from "./rows.ts";
import { onChange as listen } from "./rows.ts";
import { runFails, runRefused, resumeRun, SETTLED } from "./transitions.ts";
import { continueRun, rejectRun } from "./runs.ts";
import { createFollower } from "./stage.ts";
import type { Follower } from "./stage.ts";
import type { Engine, EngineOptions, HookRegistry, OwnedHooks, PipelineHooks, Run, StageDefinition, StepRegistry } from "./types.ts";

// The three values are the doc's own (§7.6, the options of the engine).
export const DEFAULT_ENGINE_LOOK_MS: number = 1000;
export const DEFAULT_HEARTBEAT_MS: number = 10000;
export const DEFAULT_STALE_MS: number = 600000;

/** How long a stop waits for the code of a step that was told to stop (§6.3.5). A step that will not stop keeps nobody waiting. */
const STOP_GRACE_MS = 5000;
/** The statuses of a run that ended. */
const ENDED: readonly Run["status"][] = ["done", "failed", "rejected", "cancelled"];

/**
 * The runs followed in this process, by ledger file. One process has one engine, but a test puts two
 * on one file, and the rule holds there too: a run that an engine here follows is never taken up by
 * another, whatever pid the row says.
 */
const FOLLOWED = new Map<string, Set<string>>();

/** Whether a process has that pid (§6.3.5): `process.kill(pid, 0)` fails with `ESRCH` when none does. Any other failure is not a dead process: a pid this user may not signal is alive. */
function aliveByOs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export function createStepRegistry(): StepRegistry {
  const definitions = new Map<string, StageDefinition>();
  return {
    add(definition: StageDefinition): void {
      // A step is known by its id, in the pipeline of every company: two with one would be one nobody can tell apart.
      if (definitions.has(definition.id)) throw new ConfigError(`the step "${definition.id}" is registered twice: every step has one definition`);
      definitions.set(definition.id, definition);
    },
    get: (id: string) => definitions.get(id),
    ids: () => [...definitions.keys()],
  };
}

export function createHookRegistry(): HookRegistry {
  const owned: OwnedHooks[] = [];
  return {
    add(owner: string, hooks: PipelineHooks): void {
      owned.push({ owner, hooks });
    },
    list: () => [...owned],
  };
}

export function createEngine(ctx: Ctx, options: EngineOptions): Engine {
  const ledger = ctx.ledger;
  const { queue, steps } = options;
  const pid = options.pid ?? process.pid;
  const alive = options.alive ?? aliveByOs;
  const lookMs = options.lookMs ?? DEFAULT_ENGINE_LOOK_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));

  let running = false;
  let timer: NodeJS.Timeout | null = null;
  /** The look asked for at once. */
  let soon: NodeJS.Immediate | null = null;
  /** Whether a look was asked for while one ran, or none was planned. */
  let woken = false;
  /** The look that runs now. */
  let looking: Promise<void> | null = null;
  let follower: Follower | null = null;
  /** The newest event the hooks have read. */
  let cursor = 0;
  let followed = FOLLOWED.get(ledger.file);
  if (followed === undefined) {
    followed = new Set<string>();
    FOLLOWED.set(ledger.file, followed);
  }
  const here = followed;

  /** A run that follows no more is given up here; its step is told why. */
  const giveUp = (current: Follower, run: Run | undefined): void => {
    follower = null;
    here.delete(current.id);
    current.halt(run !== undefined && ENDED.includes(run.status) ? "cancel" : "stop");
    // The pipeline is free: the next look comes at once.
    wake();
  };

  // ---- the run this process follows ----

  /** The heartbeat (§6.3.5): written whenever the last beat is `heartbeatMs` old. It is not a change of the run: nobody is told of it. */
  const beat = (run: Run): void => {
    const now = ctx.clock();
    const last = run.heartbeatAt === null ? Number.NaN : Date.parse(run.heartbeatAt);
    if (Number.isFinite(last) && now - last < heartbeatMs) return;
    tx(ledger, () => {
      execute(ledger, "UPDATE runs SET heartbeatAt = ? WHERE id = ? AND status = 'running' AND owner = ?", [iso(now), run.id, pid]);
    });
  };

  /** A fault outside the work of any stage, the engine's own or the ledger's: the run fails with its message, as a stage that threw does (§6.3.11). */
  const failsOutside = (id: string, error: unknown): void => {
    const message = said(error);
    commit(ctx, (now) => {
      const run = runById(ledger, id);
      if (run === undefined || run.status !== "running" || run.owner !== pid) return;
      const stage = stagesIn(ledger, id).find((one) => !SETTLED.includes(one.status));
      if (stage === undefined) return;
      if (stage.status === "running") runFails(ledger, run, stage, message, now.at, now.ms);
      else runRefused(ledger, run, stage, message, now.at);
    });
  };

  /** Whether this process still follows the run: it runs, and it is this process that owns it. */
  const mine = (id: string): Run | undefined => {
    const run = runById(ledger, id);
    return run !== undefined && run.status === "running" && run.owner === pid ? run : undefined;
  };

  const follow = (): void => {
    const current = follower;
    if (current === null) return;
    // Read before anything is done to the run: ended by a canceller, waiting for the operator, or taken up by another, it is given up at once.
    const before = mine(current.id);
    if (before === undefined) {
      giveUp(current, runById(ledger, current.id));
      return;
    }
    try {
      // While a step runs, its limit is looked at and its log written. Then the run goes one stage on.
      current.look();
      current.drive();
    } catch (error) {
      // A ledger out of reach is no fault of the run: it is said, and the next look looks again.
      if (transient(error)) throw error;
      failsOutside(current.id, error);
    }
    // The stage that ended may have ended the run, or made it wait.
    const after = mine(current.id);
    if (after === undefined) giveUp(current, runById(ledger, current.id));
    else beat(after);
  };

  // ---- following nothing ----

  /** Makes this process the one that drives a run it owns (§6.3.5). The run is not driven before the next look. */
  const takeUp = (id: string): void => {
    const run = runById(ledger, id);
    if (run === undefined) return;
    follower = createFollower(ctx, run, { queue, steps, wake });
    here.add(id);
  };

  /**
   * Gone (§6.3.5): no owner, no process with that pid, or a heartbeat `staleMs` old. And a run that
   * says this process's own pid while no engine in it follows it: no other process can have that pid,
   * so an engine that stopped left it, and the next start takes it up without waiting for its beat to
   * grow old.
   */
  const ownerless = (run: Run): boolean => {
    if (run.owner === pid && !here.has(run.id)) return true;
    if (run.owner === null || !alive(run.owner)) return true;
    const beatAt = run.heartbeatAt === null ? Number.NaN : Date.parse(run.heartbeatAt);
    return !Number.isFinite(beatAt) || ctx.clock() - beatAt >= staleMs;
  };

  /** R10: a running run whose owner is gone is taken up, the oldest first, and followed from now on. Gives the run taken up, or null. */
  const recover = (): string | null => {
    const run = runsIn(ledger, ["running"]).find(ownerless);
    if (run === undefined) return null;
    const taken = commit(ctx, (now) => (resumeRun(ledger, run, pid, now.at) ? run.id : null));
    if (taken !== null) takeUp(taken);
    return taken;
  };

  /** The runs that wait for the operator (§6.3.8): a to-do done by hand continues the run, a to-do cancelled by hand rejects it. */
  const gates = (): void => {
    for (const run of runsIn(ledger, ["waiting"])) {
      const todo = run.waitingFor === null ? undefined : queue.get(run.waitingFor);
      if (todo === undefined) continue;
      try {
        if (todo.status === "done") continueRun(ctx, queue, run.id);
        else if (todo.status === "cancelled") rejectRun(ctx, queue, run.id);
      } catch (error) {
        // The run changed between the look and the call. It is somebody else's now, and nothing is done.
        if (!(error instanceof Refusal)) throw error;
      }
    }
  };

  /** R2: the oldest queued run, only when no run is running (§6.3.5). Its pipeline is checked with the registered steps before the transaction, outside it (§6.3.11). */
  const claim = (): void => {
    if (runsIn(ledger, ["running"]).length > 0) return;
    for (const run of runsIn(ledger, ["queued"])) {
      let refusal: string | null = null;
      try {
        checkedPipeline(ctx, run.pipeline, steps);
      } catch (error) {
        if (transient(error)) throw error;
        refusal = said(error);
      }
      if (refusal === null) {
        const taken = commit(ctx, (now) => {
          const fresh = runById(ledger, run.id);
          // Changed between the look and this transaction: a run cancelled in between is left as it is, and nothing is written.
          if (fresh === undefined || fresh.status !== "queued") return null;
          changeRun(ledger, fresh.id, { status: "running", startedAt: fresh.startedAt ?? now.at, owner: pid, heartbeatAt: now.at });
          addEvent(ledger, { at: now.at, kind: "run.started", message: `run ${fresh.id} started`, runId: fresh.id, data: { run: fresh.id } });
          return fresh.id;
        });
        if (taken !== null) {
          takeUp(taken);
          return;
        }
        continue;
      }
      // A refusal fails the run before any stage starts (R4 from `queued`): every stage is skipped, and the engine goes on to the next queued run.
      const why = refusal;
      commit(ctx, (now) => {
        const fresh = runById(ledger, run.id);
        if (fresh !== undefined && fresh.status === "queued") runRefused(ledger, fresh, stagesIn(ledger, fresh.id)[0], why, now.at);
      });
    }
  };

  // ---- a look ----

  const look = async (): Promise<void> => {
    try {
      if (follower !== null) follow();
      else {
        // Following nothing: what a dead owner left is taken up first (D84), then the gates are answered, and a run is claimed.
        // The gates before the claim: a run continued by a to-do done by hand is claimed in the same look.
        const taken = recover();
        gates();
        if (taken === null) claim();
        // A run taken up or claimed is not driven in the look that found it: the next look, at once, does (§6.3.5).
        if (follower !== null) wake();
      }
    } catch (error) {
      // The ledger is busy or closed, or a fault got away. Nothing more is done in this look; the next looks again.
      log(`the engine's look did not end well: ${said(error)}`);
    }
    // The hooks, after the changes of the look (§6.3.12).
    try {
      cursor = await runHooks(ctx, options.hooks.list(), cursor, log);
    } catch (error) {
      log(`the hooks were not called after the last event read: ${said(error)}`);
    }
  };

  const loop = async (): Promise<void> => {
    soon = null;
    timer = null;
    if (!running) return;
    looking = look();
    await looking;
    looking = null;
    schedule();
  };

  /** Plans the next look: at once when one was asked for, else in `lookMs`. */
  const schedule = (): void => {
    if (!running) return;
    if (woken) {
      woken = false;
      soon = setImmediate(loop);
      return;
    }
    timer = setTimeout(loop, lookMs);
    // An engine that was forgotten holds no process up: one that runs has the server to keep it up.
    timer.unref();
  };

  const wake = (): void => {
    if (!running) return;
    woken = true;
    if (soon !== null) return;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
      soon = setImmediate(loop);
    }
    // A look that runs now comes back at once when it is done.
  };

  return {
    start: async (): Promise<void> => {
      // Called again while it runs: the look that runs now is waited for, and none other is started.
      if (running) {
        await looking;
        return;
      }
      running = true;
      // What the log held before is never hooked (§6.3.12): a run that ended while no engine ran is not announced again.
      cursor = newestEventId(ledger);
      looking = look();
      await looking;
      looking = null;
      schedule();
    },
    stop: async (): Promise<void> => {
      running = false;
      woken = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (soon !== null) {
        clearImmediate(soon);
        soon = null;
      }
      const current = follower;
      follower = null;
      if (current !== null) here.delete(current.id);
      // A graceful stop (§6.3.5): the code of a step is told to stop and its child is stopped by its handle. The rows are left as they are.
      if (current !== null) current.halt("stop");
      // A look that runs comes to its end first: it drives nothing any more.
      await looking;
      if (current !== null) await current.idle(STOP_GRACE_MS);
    },
    wake,
    following: (): string[] => (follower === null ? [] : [follower.id]),
    onChange: (listener: () => void): (() => void) => listen(ctx, listener),
  };
}
