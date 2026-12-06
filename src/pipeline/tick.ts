// A stage of kind `job` from start to end (§6.3.2): it puts one tick in the queue for the role it
// names, and waits for it. It has no limit of its own, because waiting for a worker is not work
// (§6.2.12). When it starts it looks at the newest tick of its run and stage, and makes one only when
// there is none that is open or done: a tick from before a restart is waited for, and a tick that is
// done is not repeated.
//
// Every change is one transaction that reads the stage again first (§6.3.9): a canceller may have
// ended the stage between two looks, and then nothing is written to it.
import { iso, nextId } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import { buildTickPrompt, createRoles } from "../roles/index.ts";
import type { Role, TickSpec } from "../roles/index.ts";
import { appended } from "./control.ts";
import { definitionAt } from "./config.ts";
import { changeStage, commit, newestTickId, said, transient, watchTick } from "./rows.ts";
import type { Moment, TickWatch } from "./rows.ts";
import { runFails, stageDone, startStage } from "./transitions.ts";
import type { Visit } from "./stage.ts";
import type { JobStageDef, Run, Stage, StageStatus } from "./types.ts";

/** What the one who drives a run does for any stage, and what a `job` stage needs of it. */
export interface StageBase {
  readonly run: Run;
  /** The stage as it stands now, if it is still in the status it was seen in. */
  still(stage: Stage, status: StageStatus): Stage | undefined;
  /** S5, with S2 before it when the stage is still pending, and R4: the stage fails because what it needs is not there. */
  cannotStart(stage: Stage, message: string): void;
  /** A line of the stage's log on its own: not a change of the stage, so nobody is told of it. */
  logLine(stage: Stage, line: string): void;
}

export interface TickStage {
  /** S2 of a `job` stage, and what it finds: a tick to make, one to wait for, or one that is done. */
  start(stage: Stage): Visit;
  /** The tick a `job` stage waits for is looked at. */
  watch(stage: Stage): Visit;
}

/** What the log of a stage says of its tick (§6.3.2). `at` is now, as the ledger keeps it. */
function tickLine(at: string, job: string, tick: TickWatch): string {
  switch (tick.status) {
    case "queued":
      return tick.availableAt !== null && tick.availableAt > at
        ? `job ${job} back in the queue, next attempt at ${tick.availableAt} (${tick.error ?? "no reason kept"})`
        : `job ${job} queued: waiting for a worker`;
    case "leased":
      return `job ${job} leased by ${tick.leasedBy ?? "nobody"} (attempt ${tick.attempts})`;
    case "done":
      return `job ${job} done`;
    case "failed":
      return `job ${job} failed: ${tick.error ?? "no reason kept"}`;
    default:
      return `job ${job} ${tick.status}`;
  }
}

/** What a stage says when its tick ended badly (§6.3.2). The operator cancelled a tick by hand: the stage makes no new one behind their back. */
function failedTick(job: string, tick: TickWatch): string {
  return tick.status === "cancelled" ? `job ${job} was cancelled: cancel the run to stop it` : tickLine("", job, tick);
}

export function createTickStage(ctx: Ctx, queue: Queue, base: StageBase): TickStage {
  const ledger = ctx.ledger;
  const { run } = base;
  const id = run.id;
  /** The tick the stage waits for, as its log last told of it. */
  let told: { job: string; status: string } | null = null;

  const start = (stage: Stage): Visit => {
    let open: (now: Moment, fresh: Stage) => Visit;
    try {
      // Read before anything is written: what the stage asks of the file and of the roles as they are now.
      const { def } = definitionAt(ctx, run, stage);
      const job = def as JobStageDef;
      const role: Role = createRoles(ctx).get(job.role);
      const spec: TickSpec = {
        stage: job.name,
        title: job.title,
        authority: job.authority,
        task: job.task,
        reads: job.reads,
        notReads: job.notReads,
        writes: job.writes,
        commands: job.commands,
        rules: job.rules,
      };
      open = (now, fresh) => {
        const started = startStage(ledger, run, fresh, now.at);
        const tickId = newestTickId(ledger, id, stage.name);
        const tick = tickId === undefined ? undefined : watchTick(ledger, tickId);
        // Not there, failed or cancelled: a new tick. One that failed or was cancelled belongs to an attempt of the stage that ended before this one.
        if (tickId === undefined || tick === undefined || tick.status === "failed" || tick.status === "cancelled") {
          const jobId = nextId(ctx, "job");
          const { prompt, writes } = buildTickPrompt(ctx, role, spec, { runId: id, jobId });
          queue.enqueue({
            id: jobId,
            kind: "tick",
            role: job.role,
            title: job.title,
            prompt,
            task: job.task,
            writes: writes.map((path, at) => ({ path, shape: job.writes[at]?.shape ?? "" })),
            origin: "pipeline",
            runId: id,
            stage: job.name,
          });
          const line = tickLine(now.at, jobId, { status: "queued", leasedBy: null, attempts: 0, error: null, availableAt: now.at });
          changeStage(ledger, id, stage.name, { jobId, log: appended(started.log, line) });
          told = { job: jobId, status: "queued" };
          return "waits";
        }
        // Queued or leased: a worker may hold it from before a restart. The stage waits for it.
        changeStage(ledger, id, stage.name, { jobId: tickId });
        if (tick.status === "done") {
          stageDone(ledger, run, started, now.at, now.ms, false, appended(started.log, `job ${tickId} done`));
          return "again";
        }
        changeStage(ledger, id, stage.name, { log: appended(started.log, tickLine(now.at, tickId, tick)) });
        told = { job: tickId, status: tick.status };
        return "waits";
      };
    } catch (error) {
      if (transient(error)) throw error;
      base.cannotStart(stage, said(error));
      return "ended";
    }
    try {
      return commit(ctx, (now) => {
        const fresh = base.still(stage, "pending");
        return fresh === undefined ? "again" : open(now, fresh);
      });
    } catch (error) {
      // Nothing of the start was kept (§4, rule 5). The stage fails with what went wrong.
      if (transient(error)) throw error;
      base.cannotStart(stage, said(error));
      return "ended";
    }
  };

  const watch = (stage: Stage): Visit => {
    const job = stage.jobId;
    const tick = job === null ? undefined : watchTick(ledger, job);
    if (job === null || tick === undefined) {
      // No queue of the kernel removes a tick while it is open: this is a row changed by hand. The stage is ended all the same, and the run with it: a stage must never wait for ever.
      base.cannotStart(stage, job === null ? "the stage runs and names no tick: the table stages was changed by hand" : `job ${job} is not in the queue any more: the table jobs was changed by hand`);
      return "ended";
    }
    const line = tickLine(iso(ctx.clock()), job, tick);
    if (tick.status !== "done" && tick.status !== "failed" && tick.status !== "cancelled") {
      // It waits on: the tick has attempts left. Each change of its status is a line of the stage's log.
      if (told === null || told.job !== job || told.status !== tick.status) {
        base.logLine(stage, line);
        told = { job, status: tick.status };
      }
      return "waits";
    }
    const visit = commit(ctx, (now) => {
      const fresh = base.still(stage, "running");
      if (fresh === undefined) return "again";
      if (tick.status === "done") stageDone(ledger, run, fresh, now.at, now.ms, false, appended(fresh.log, line));
      else runFails(ledger, run, fresh, failedTick(job, tick), now.at, now.ms, appended(fresh.log, line));
      return tick.status === "done" ? "again" : "ended";
    });
    told = null;
    return visit;
  };

  return { start, watch };
}
