// What starts, shows, ends and starts again a run, as the operator, the page and the routine call it
// (§6.3.3): start, cancel, continue, reject, retry, and the views. Each change is one transaction and
// writes its event in it (§6.24): a run, its stages and the line that says what happened stand or fall
// together. A run is ended through the transitions of transitions.ts, which the engine uses too, so a
// run ends in one shape whoever ends it.
import { addEvent, nextId, Refusal } from "../core/index.ts";
import type { Ctx, Ledger } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import { checkRoles, loadPipelines, pipelineNamed } from "./config.ts";
import { changeRun, changeStage, commit, existingRun, insertRun, insertStage, newestRuns, runById, stageThere, stagesIn } from "./rows.ts";
import { CANCELLED, endRun, noteOf, runRejected, stageCancelled, stageDone } from "./transitions.ts";
import type { Run, RunOrigin, RunStatus, RunView, Stage, StageDef, StageView } from "./types.ts";

/** The statuses a run can be cancelled from (R8). */
const CANCELABLE: readonly RunStatus[] = ["queued", "running", "waiting"];
/** How many lines of a stage's log a view shows; the whole tail is behind `stageLog` (§6.3.7). */
const SHOWN_LINES = 40;

/** S1: a stage of a new run, at its position. Only a step has a limit (§6.3.6). */
function stageRow(runId: string, def: StageDef, position: number): Stage {
  return {
    runId,
    name: def.name,
    title: def.title,
    position,
    kind: def.kind,
    status: "pending",
    attempts: 0,
    limitMinutes: def.kind === "step" ? def.limitMinutes : null,
    activeMs: 0,
    waitedMs: 0,
    startedAt: null,
    endedAt: null,
    error: null,
    log: "",
    jobId: null,
  };
}

/** The stage a waiting run waits at (S4). */
function waitingStage(ledger: Ledger, id: string): Stage {
  const stage = stagesIn(ledger, id).find((one) => one.status === "waiting");
  if (stage === undefined) {
    throw new Refusal(409, `${id} is waiting, but none of its stages is: no pipeline makes that, so the table stages was changed by hand`);
  }
  return stage;
}

/** The to-do of a waiting stage as it stands; undefined when the stage names none or the job is gone. */
function todoOf(queue: Queue, stage: Stage): { id: string; status: string } | undefined {
  return stage.jobId === null ? undefined : queue.get(stage.jobId);
}

/** R1. Throws ConfigError, and Refusal (400, 404). */
export function startRun(ctx: Ctx, input: { pipeline?: string; origin: RunOrigin }): Run {
  // Read and checked before anything is written (§6.3.11): the file as it is now, without the steps.
  const pipeline = pipelineNamed(loadPipelines(ctx), input.pipeline);
  checkRoles(ctx, pipeline);
  return commit(ctx, (now) => {
    const ledger = ctx.ledger;
    const run: Run = {
      id: nextId(ctx, "run"),
      pipeline: pipeline.id,
      status: "queued",
      origin: input.origin,
      createdAt: now.at,
      startedAt: null,
      endedAt: null,
      error: null,
      owner: null,
      heartbeatAt: null,
      waitingFor: null,
    };
    insertRun(ledger, run);
    pipeline.stages.forEach((def, position) => insertStage(ledger, stageRow(run.id, def, position)));
    addEvent(ledger, { at: now.at, kind: "run.queued", message: `run ${run.id} queued (${run.origin}): ${run.pipeline}`, runId: run.id, data: { run: run.id } });
    return run;
  });
}

/** R8, with `cancelRunJobs` (§6.3.9). Throws Refusal (404, 409). */
export function cancelRun(ctx: Ctx, queue: Queue, id: string): Run {
  return commit(ctx, (now) => {
    const ledger = ctx.ledger;
    const run = existingRun(ledger, id);
    if (!CANCELABLE.includes(run.status)) {
      throw new Refusal(409, `${id} is ${run.status}: only a queued, running or waiting run can be cancelled`);
    }
    for (const stage of stagesIn(ledger, id)) {
      // S10. A stage that ended in any other way is left as it is: what it did stays said.
      if (stage.status === "pending") changeStage(ledger, id, stage.name, { status: "skipped" });
      else if (stage.status === "running" || stage.status === "waiting") {
        // S6 and S9. The canceller writes the row, so a stage never stays running when the process that ran it is dead.
        stageCancelled(ledger, run, stage, now.at, now.ms);
        // The to-do of a gate is cancelled, unless the operator ended it already: the queue refuses one that is not open.
        const todo = todoOf(queue, stage);
        if (todo !== undefined && todo.status === "open") queue.cancel(todo.id);
      }
    }
    // The open ticks of the run (§6.2.9): those that wait are cancelled, those a worker holds are asked to stop.
    queue.cancelRunJobs(id);
    endRun(ledger, run, "cancelled", now.at, CANCELLED);
    addEvent(ledger, { at: now.at, kind: "run.cancelled", message: `run ${id} cancelled by the operator`, runId: id, data: { run: id } });
    return runById(ledger, id) ?? run;
  });
}

/** R6 (§6.3.8). Throws Refusal (404, 409). */
export function continueRun(ctx: Ctx, queue: Queue, id: string): Run {
  return commit(ctx, (now) => {
    const ledger = ctx.ledger;
    const run = existingRun(ledger, id);
    if (run.status !== "waiting") throw new Refusal(409, `${id} is ${run.status}, not waiting: only a waiting run can be continued`);
    const stage = waitingStage(ledger, id);
    stageDone(ledger, run, stage, now.at, now.ms, true);
    // The to-do is done, unless the operator ended it already: the queue refuses one that is not open.
    const todo = todoOf(queue, stage);
    if (todo !== undefined && todo.status === "open") queue.finishTodo(todo.id);
    changeRun(ledger, id, { status: "queued", waitingFor: null });
    addEvent(ledger, { at: now.at, kind: "run.continued", message: `run ${id} continues after the operator`, runId: id, data: { run: id } });
    return runById(ledger, id) ?? run;
  });
}

/** R7 (§6.3.8). Throws Refusal (404, 409). */
export function rejectRun(ctx: Ctx, queue: Queue, id: string, note?: string): Run {
  return commit(ctx, (now) => {
    const ledger = ctx.ledger;
    const run = existingRun(ledger, id);
    if (run.status !== "waiting") throw new Refusal(409, `${id} is ${run.status}, not waiting: only a waiting run can be rejected`);
    const stage = waitingStage(ledger, id);
    runRejected(ledger, run, stage, noteOf(note), now.at);
    // The to-do is cancelled, unless it ended already: one the operator cancelled by hand says so itself.
    const todo = todoOf(queue, stage);
    if (todo !== undefined && todo.status === "open") queue.cancel(todo.id);
    return runById(ledger, id) ?? run;
  });
}

/** R9 (§6.3.10). Throws Refusal (404, 409). */
export function retryRun(ctx: Ctx, id: string): Run {
  return commit(ctx, (now) => {
    const ledger = ctx.ledger;
    const run = existingRun(ledger, id);
    if (run.status !== "failed") throw new Refusal(409, `${id} is ${run.status}: only a failed run can be retried`);
    for (const stage of stagesIn(ledger, id)) {
      // S12. What went wrong stays on a stage until it starts again, where S2 clears it: the operator reads why until then.
      if (stage.status === "failed" || stage.status === "skipped") changeStage(ledger, id, stage.name, { status: "pending" });
    }
    changeRun(ledger, id, { status: "queued", endedAt: null, error: null });
    addEvent(ledger, { at: now.at, kind: "run.retried", message: `run ${id} retried by the operator`, runId: id, data: { run: id } });
    return runById(ledger, id) ?? run;
  });
}

// ---- reading ----

export function getRun(ctx: Ctx, id: string): Run | undefined {
  return runById(ctx.ledger, id);
}

/** Newest first; 50 unless given. */
export function listRuns(ctx: Ctx, limit?: number): Run[] {
  return newestRuns(ctx.ledger, limit);
}

export function stagesOf(ctx: Ctx, runId: string): Stage[] {
  return stagesIn(ctx.ledger, runId);
}

/** The lines of a stage's tail, as they are kept: joined with a line break (§6.3.7). */
function lines(log: string): string[] {
  return log === "" ? [] : log.split("\n");
}

/** The time of a stage's last attempt, as a view shows it (§7.6, `StageView`). */
function lasted(ctx: Ctx, stage: Stage): number | null {
  if (stage.startedAt === null) return null;
  const started = Date.parse(stage.startedAt);
  const ended = stage.endedAt === null ? ctx.clock() : Date.parse(stage.endedAt);
  // A timestamp that is not one, in a row written by hand, is no time to show.
  return Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, ended - started) : null;
}

export function runView(ctx: Ctx, run: Run): RunView {
  const stages = stagesIn(ctx.ledger, run.id).map((stage): StageView => {
    const { log, ...rest } = stage;
    return { ...rest, logLines: lines(log).slice(-SHOWN_LINES), ms: lasted(ctx, stage) };
  });
  return { ...run, stages };
}

/** Newest first; 50 unless given. */
export function runViews(ctx: Ctx, limit?: number): RunView[] {
  return newestRuns(ctx.ledger, limit).map((run) => runView(ctx, run));
}

/** Every line of a stage's tail. Throws Refusal (404). */
export function stageLog(ctx: Ctx, runId: string, stage: string): string[] {
  existingRun(ctx.ledger, runId);
  return lines(stageThere(ctx.ledger, runId, stage).log);
}
