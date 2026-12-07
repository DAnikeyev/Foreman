// One run from its claim to its end, as the process that owns it drives it (§6.3.2, §6.3.8, §6.3.11):
// the first stage that is not settled is looked at, started, waited for and ended, one at a time.
// Here are what the kinds of stage share, a step (the code a module registered, under a control that
// can stop it) and an operator stage (its to-do); the job stage and its tick are in tick.ts.
//
// Every change is one transaction that reads the stage again first: a canceller may have ended the
// stage between two looks, and then nothing is written to it (§6.3.9). The engine looks at the run
// again and again; the code of a step is never waited for in a look, its return makes the engine look.
import { tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import { appended, createControl, createTail } from "./control.ts";
import type { StageControlOf, StageLog } from "./control.ts";
import { definitionAt } from "./config.ts";
import { changeStage, commit, runById, said, stageById, stagesIn, transient } from "./rows.ts";
import { createTickStage } from "./tick.ts";
import { REJECTED, runDone, runFails, runRejected, runWaits, SETTLED, stageDone, startStage } from "./transitions.ts";
import type { Run, Stage, StageDefinition, StageStatus, StepRegistry } from "./types.ts";

/** What the engine gives the one who drives a run. */
export interface FollowerOptions {
  queue: Queue;
  steps: StepRegistry;
  /** Makes the next look of the engine come at once. */
  wake(): void;
}

/** An attempt of a step whose code runs, or ran, here. */
interface Attempt {
  readonly stage: Stage;
  readonly control: StageControlOf;
  readonly tail: StageLog;
  /** Null while the code runs; then whether it returned, or what it threw. */
  outcome: "returned" | { error: unknown } | null;
}

/** What came of a look at a stage: it waits now, the next is looked at at once, or the run is no longer this process's to drive. */
export type Visit = "waits" | "again" | "ended";

export interface Follower {
  readonly id: string;
  /** Looks at the run: ends the stage whose work ended, and starts the next. A step's code is never waited for here. */
  drive(): void;
  /** While a step runs: looks at its limit, ends its stage when it is exceeded, and writes its log when due. */
  look(): void;
  /** Asks the step that runs to stop, and writes nothing: the rows are left to who ends the run. */
  halt(reason: "cancel" | "stop"): void;
  /** Resolves when no code of a step runs here, or when `graceMs` has passed. */
  idle(graceMs: number): Promise<void>;
}

/** What a stage that exceeded its limit says (§6.3.6). */
function timedOut(stage: Stage): string {
  return `stage ${stage.name} timed out: it exceeded its limit of ${stage.limitMinutes} min of its own work`;
}

/** What a step that is not registered says, as its stage fails (§6.3.11). */
function noStep(steps: StepRegistry, uses: string): string {
  const list = steps.ids();
  return `no step "${uses}": the registered steps are ${list.length === 0 ? "none" : list.join(", ")}`;
}

export function createFollower(ctx: Ctx, run: Run, options: FollowerOptions): Follower {
  const ledger = ctx.ledger;
  const { queue, steps } = options;
  const id = run.id;
  /** The attempt of a step whose code runs here, or whose return is not dealt with yet. */
  let attempt: Attempt | null = null;
  /** What ends `idle`. */
  const idlers: (() => void)[] = [];
  let stopped = false;

  /** The stage as it stands now, if it is still in the status it was seen in. */
  const still = (stage: Stage, status: StageStatus): Stage | undefined => {
    const now = stageById(ledger, id, stage.name);
    return now !== undefined && now.status === status ? now : undefined;
  };

  const drop = (): void => {
    attempt = null;
    for (const idle of idlers.splice(0)) idle();
  };

  /** S5, with S2 before it when the stage is still pending, and R4: the stage fails because what it needs is not there. */
  const cannotStart = (stage: Stage, message: string): void => {
    commit(ctx, (now) => {
      const freshRun = runById(ledger, id);
      if (freshRun === undefined || freshRun.status !== "running") return;
      const fresh = stageById(ledger, id, stage.name);
      if (fresh === undefined) return;
      // A stage that never started is started and failed at once, so that it has its attempt; one that runs is failed where it stands.
      if (fresh.status === "pending") runFails(ledger, freshRun, startStage(ledger, freshRun, fresh, now.at), message, now.at, now.ms);
      else if (fresh.status === "running") runFails(ledger, freshRun, fresh, message, now.at, now.ms);
    });
  };

  /** A line of the stage's log on its own: not a change of the stage, so nobody is told of it. */
  const logLine = (stage: Stage, line: string): void => {
    tx(ledger, () => {
      const fresh = still(stage, "running");
      if (fresh !== undefined) changeStage(ledger, id, stage.name, { log: appended(fresh.log, line) });
    });
  };

  const tick = createTickStage(ctx, queue, { run, still, cannotStart, logLine });

  // ---- a step: the code a module registered ----

  /** S2 of a `step`, then its code, started and not waited for (§6.3.11). */
  const startStep = (stage: Stage): Visit => {
    let definition: StageDefinition;
    try {
      const { def } = definitionAt(ctx, run, stage);
      const uses = def.kind === "step" ? def.uses : stage.name;
      const found = def.kind === "step" ? steps.get(def.uses) : undefined;
      if (found === undefined) throw new Error(noStep(steps, uses));
      definition = found;
    } catch (error) {
      if (transient(error)) throw error;
      cannotStart(stage, said(error));
      return "ended";
    }
    // On its own, and before the code runs: the row says the stage runs, whatever the code does then.
    let started: Stage | undefined;
    const visit = commit(ctx, (now) => {
      const fresh = still(stage, "pending");
      if (fresh === undefined) return "again";
      started = startStage(ledger, run, fresh, now.at);
      return "waits";
    });
    if (started !== undefined) startCode(started, definition);
    return visit;
  };

  const startCode = (stage: Stage, definition: StageDefinition): void => {
    const tail = createTail(ctx, id, stage.name);
    const control = createControl({
      clock: ctx.clock,
      limitMs: stage.limitMinutes === null ? null : stage.limitMinutes * 60_000,
      timedOut: timedOut(stage),
      line: tail.line,
    });
    const current: Attempt = { stage, control, tail, outcome: null };
    attempt = current;
    const settle = (outcome: Attempt["outcome"]): void => {
      if (attempt !== current) return;
      // An engine that stops, or a run that was taken from it, leaves the rows as they are: what the code came to is nobody's now.
      if (stopped) {
        drop();
        return;
      }
      current.outcome = outcome;
      options.wake();
    };
    // The code is the module's: what it throws, how long it takes and whether it ever returns are its own.
    try {
      Promise.resolve(definition.run({ ctx, run, stage, log: tail.line, control })).then(
        () => settle("returned"),
        (error: unknown) => settle({ error }),
      );
    } catch (error) {
      settle({ error });
    }
  };

  /** Ends the stage of the attempt whose code is done, or whose limit is exceeded (§6.3.6): a stage does not wait for code that was told to stop. */
  const endAttempt = (): void => {
    const current = attempt;
    if (current === null) return;
    const { control, tail, stage } = current;
    const asked = control.asked;
    const outcome = current.outcome;
    if (outcome === null && asked !== "timeout") return;
    // Why the step was asked to stop while the run was not cancelled: it stopped itself, and the halt says why.
    let stopping: string | null = null;
    if (outcome === "returned" && asked !== null && asked !== "timeout") {
      try {
        control.check();
      } catch (error) {
        stopping = said(error);
      }
    }
    const failed =
      asked === "timeout" || control.over
        ? timedOut(stage)
        : outcome !== null && typeof outcome === "object"
          ? said(outcome.error)
          : stopping;
    commit(ctx, (now) => {
      // Ended by a canceller while the code ran: the row is theirs, and nothing is written over it.
      const fresh = still(stage, "running");
      if (fresh === undefined) return;
      if (failed === null) stageDone(ledger, run, fresh, now.at, now.ms, false, tail.text());
      else runFails(ledger, run, fresh, failed, now.at, now.ms, tail.text());
    });
    drop();
  };

  // ---- an operator stage: the to-do ----

  /** S2 of an `operator` stage, and what its to-do says (§6.3.8). */
  const visitGate = (stage: Stage): Visit =>
    commit(ctx, (now) => {
      const fresh = still(stage, "pending");
      if (fresh === undefined) return "again";
      const started = startStage(ledger, run, fresh, now.at);
      // Opened once for ever (§6.2.11): a retried run finds the to-do of its earlier pass, and what it became.
      const todo = queue.openTodo({ title: fresh.title, origin: "pipeline", note: `run ${id} waits at stage ${fresh.name}`, onceKey: `stage:${id}:${fresh.name}` });
      changeStage(ledger, id, stage.name, { jobId: todo.id });
      if (todo.status === "done") {
        stageDone(ledger, run, started, now.at, now.ms, false);
        return "again";
      }
      if (todo.status === "cancelled") runRejected(ledger, run, started, REJECTED, now.at);
      else runWaits(ledger, run, started, todo.id, now.at);
      return "ended";
    });

  /** A stage in a status no transition leaves it in while its run runs: a fault, and the run fails with it. */
  const unexpected = (stage: Stage): never => {
    throw new Error(`stage ${stage.name} of run ${id} is ${stage.status}, which a running run cannot hold: the table stages was changed by hand`);
  };

  // ---- the run ----

  const drive = (): void => {
    if (stopped) return;
    for (;;) {
      if (attempt !== null) {
        endAttempt();
        // The code runs on, and its limit is not exceeded: the stage waits for it.
        if (attempt !== null) return;
      }
      // Read again at every stage: a canceller, or the stage before, may have ended the run.
      const current = runById(ledger, id);
      if (current === undefined || current.status !== "running") return;
      const next = stagesIn(ledger, id).find((stage) => !SETTLED.includes(stage.status));
      if (next === undefined) {
        // R3: every stage is settled. The run is read once more inside the change: a canceller may have ended it since.
        commit(ctx, (now) => {
          const fresh = runById(ledger, id);
          if (fresh !== undefined && fresh.status === "running") runDone(ledger, fresh, now.at);
        });
        return;
      }
      const visit =
        next.kind === "job"
          ? next.status === "pending"
            ? tick.start(next)
            : next.status === "running"
              ? tick.watch(next)
              : unexpected(next)
          : next.kind === "step"
            ? next.status === "pending"
              ? startStep(next)
              : unexpected(next)
            : next.status === "pending"
              ? visitGate(next)
              : unexpected(next);
      // Only a stage that settled makes the next be looked at at once.
      if (visit !== "again") return;
    }
  };

  return {
    id,
    drive,
    look: (): void => {
      if (attempt === null) return;
      // While the code runs the limit is looked at (§6.3.6), and the log is written when due (§6.3.7).
      attempt.control.tick();
      attempt.tail.flush();
      endAttempt();
    },
    halt: (reason: "cancel" | "stop"): void => {
      stopped = true;
      if (attempt === null) return;
      attempt.control.halt(
        reason,
        reason === "cancel"
          ? `stage ${attempt.stage.name} cancelled by the operator`
          : `the engine stops: stage ${attempt.stage.name} is left as it is, to be taken up at the next start`,
      );
    },
    idle: (graceMs: number): Promise<void> =>
      new Promise<void>((resolve) => {
        if (attempt === null) {
          resolve();
          return;
        }
        const done = (): void => {
          clearTimeout(guard);
          resolve();
        };
        // A step that will not stop keeps nobody waiting: the rows are left as they are either way.
        const guard = setTimeout(() => {
          const at = idlers.indexOf(done);
          if (at !== -1) idlers.splice(at, 1);
          resolve();
        }, graceMs);
        idlers.push(done);
      }),
  };
}
