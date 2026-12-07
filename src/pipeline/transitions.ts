// The transitions of a run (§6.3.3) and of a stage (§6.3.4), each made one way: the commands of the
// operator and the engine make the same ones, so a run ends in one shape whoever ends it. Every one
// runs in the transaction of its caller, and writes its event in it (§6.24): a change and the line
// that says it are never there the one without the other. The row is written first and its event after
// it: an event is only read after what it says is there.
//
// `log`, where a transition takes it, is the whole tail of the stage as the engine holds it then: the
// engine writes it when the stage ends (§6.3.7). A canceller has no tail to write, and leaves the row's.
import { addEvent, execute } from "../core/index.ts";
import type { Ledger, Param } from "../core/index.ts";
import { changeRun, changeStage, runById, stageById, stagesIn } from "./rows.ts";
import type { Run, Stage, StageStatus } from "./types.ts";

/** Settled (§6.3.2): the engine never visits a settled stage again. */
export const SETTLED: readonly StageStatus[] = ["done", "skipped"];

/** What a stage that ran when its owner died says (S11). */
export const INTERRUPTED = "interrupted: the owner is gone";
/** What a rejected stage says when the operator gave no note (§6.3.8). */
export const REJECTED = "rejected by the operator";
/** What a cancelled run says (§6.3.9). */
export const CANCELLED = "cancelled by the operator";
/** A note of a rejection is kept as long as a reason of the queue: an event line and a stage's error are read, not stored whole. */
const NOTE_CHARS = 500;

function stageEvent(ledger: Ledger, at: string, kind: string, message: string, runId: string, stage: string): void {
  addEvent(ledger, { at, kind, message, runId, data: { run: runId, stage } });
}

function runEvent(ledger: Ledger, at: string, kind: string, message: string, runId: string, stage?: string): void {
  addEvent(ledger, { at, kind, message, runId, data: stage === undefined ? { run: runId } : { run: runId, stage } });
}

/** S2: the stage starts an attempt. Gives the stage as it is then. */
export function startStage(ledger: Ledger, run: Run, stage: Stage, at: string): Stage {
  changeStage(ledger, run.id, stage.name, { status: "running", attempts: stage.attempts + 1, startedAt: at, endedAt: null, error: null });
  const started = stageById(ledger, run.id, stage.name) ?? stage;
  stageEvent(ledger, at, "run.stage.started", `stage ${stage.name} started (attempt ${started.attempts})`, run.id, stage.name);
  return started;
}

/** How long the attempt of a stage that ran took to `ms`; nothing when it never started or is not in an attempt. */
function spent(stage: Stage, ms: number): number {
  if (stage.startedAt === null || stage.status !== "running") return 0;
  return Math.max(0, ms - Date.parse(stage.startedAt));
}

/** How an event says a time in seconds: one decimal, so that a stage of a moment is not said to take no time. */
export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * S3, S5, S6, S7, S8 and S9: a stage leaves the attempt or the wait it was in. The time the attempt
 * took goes to the counter of its kind: a step worked it (`activeMs`), a job stage waited it for its
 * tick (`waitedMs`). An `operator` stage has neither: nothing bounds it (§6.3.6).
 */
export function leaveStage(ledger: Ledger, run: Run, stage: Stage, status: StageStatus, error: string | null, at: string, ms: number, log?: string): void {
  const took = spent(stage, ms);
  const fields: Record<string, Param> = { status, endedAt: at, error };
  if (stage.kind === "step") fields.activeMs = stage.activeMs + took;
  else if (stage.kind === "job") fields.waitedMs = stage.waitedMs + took;
  if (log !== undefined) fields.log = log;
  changeStage(ledger, run.id, stage.name, fields);
}

/** S3, and S7 when the operator continued the run (§6.3.4). */
export function stageDone(ledger: Ledger, run: Run, stage: Stage, at: string, ms: number, continued: boolean, log?: string): void {
  leaveStage(ledger, run, stage, "done", null, at, ms, log);
  const said = continued ? `stage ${stage.name} continued by the operator` : `stage ${stage.name} done in ${seconds(spent(stage, ms))}`;
  stageEvent(ledger, at, "run.stage.done", said, run.id, stage.name);
}

/** S6 and S9, by the canceller of the run (§6.3.9). */
export function stageCancelled(ledger: Ledger, run: Run, stage: Stage, at: string, ms: number): void {
  leaveStage(ledger, run, stage, "cancelled", CANCELLED, at, ms);
  stageEvent(ledger, at, "run.stage.cancelled", `stage ${stage.name} cancelled by the operator`, run.id, stage.name);
}

/** S10: every stage after `position` that is pending is skipped. `-1` skips them all. */
export function skipAfter(ledger: Ledger, runId: string, position: number): void {
  execute(ledger, "UPDATE stages SET status = 'skipped' WHERE runId = ? AND status = 'pending' AND position > ?", [runId, position]);
}

/** R3, R4, R7 and R8: the row of a run that ended. A run that ended has no owner, beats no more and waits for nothing. */
export function endRun(ledger: Ledger, run: Run, status: "done" | "failed" | "rejected" | "cancelled", at: string, error: string | null): Run {
  changeRun(ledger, run.id, { status, endedAt: at, error, owner: null, heartbeatAt: null, waitingFor: null });
  return runById(ledger, run.id) ?? run;
}

/** R3: every stage is settled. */
export function runDone(ledger: Ledger, run: Run, at: string): void {
  endRun(ledger, run, "done", at, null);
  runEvent(ledger, at, "run.done", `run ${run.id} is done`, run.id);
}

/** S5 with R4: a stage failed for good, while it ran. The stages after it are skipped, and the run fails with the same error. */
export function runFails(ledger: Ledger, run: Run, stage: Stage, error: string, at: string, ms: number, log?: string): void {
  leaveStage(ledger, run, stage, "failed", error, at, ms, log);
  skipAfter(ledger, run.id, stage.position);
  endRun(ledger, run, "failed", at, error);
  stageEvent(ledger, at, "run.stage.failed", `stage ${stage.name} failed: ${error}`, run.id, stage.name);
  runEvent(ledger, at, "run.failed", `run ${run.id} failed at stage ${stage.name}: ${error}`, run.id, stage.name);
}

/**
 * R4 from `queued`: the run failed before any stage started, at a stage that is not in an attempt
 * (a fault outside the work of a stage, or a refusal at the claim, §6.3.11). Every stage is skipped
 * (S10). The event names the stage the run stopped at, the first of the pipeline at the claim.
 */
export function runRefused(ledger: Ledger, run: Run, stage: Stage | undefined, error: string, at: string): void {
  skipAfter(ledger, run.id, -1);
  endRun(ledger, run, "failed", at, error);
  if (stage === undefined) runEvent(ledger, at, "run.failed", `run ${run.id} failed: ${error}`, run.id);
  else runEvent(ledger, at, "run.failed", `run ${run.id} failed at stage ${stage.name}: ${error}`, run.id, stage.name);
}

/** S4 with R5: an `operator` stage waits for its to-do, and the run with it. The run gives the pipeline up. */
export function runWaits(ledger: Ledger, run: Run, stage: Stage, todo: string, at: string): void {
  changeStage(ledger, run.id, stage.name, { status: "waiting", jobId: todo });
  changeRun(ledger, run.id, { status: "waiting", waitingFor: todo, owner: null, heartbeatAt: null });
  stageEvent(ledger, at, "run.stage.waiting", `stage ${stage.name} waits for the operator (to-do ${todo})`, run.id, stage.name);
  runEvent(ledger, at, "run.waiting", `run ${run.id} waits for the operator at stage ${stage.name}`, run.id, stage.name);
}

/** The note of a rejection as it is kept: trimmed, and `rejected by the operator` when nothing was said. */
export function noteOf(note: string | undefined): string {
  const said = typeof note === "string" ? note.trim() : "";
  return said === "" ? REJECTED : said.length > NOTE_CHARS ? said.slice(0, NOTE_CHARS) : said;
}

/** S8, S10 and R7: the operator said no at a gate. The stages after it are skipped and the run is rejected. */
export function runRejected(ledger: Ledger, run: Run, stage: Stage, reason: string, at: string): void {
  changeStage(ledger, run.id, stage.name, { status: "rejected", endedAt: at, error: reason });
  skipAfter(ledger, run.id, stage.position);
  endRun(ledger, run, "rejected", at, reason);
  const said = reason === REJECTED ? `stage ${stage.name} ${REJECTED}` : `stage ${stage.name} rejected by the operator: ${reason}`;
  stageEvent(ledger, at, "run.stage.rejected", said, run.id, stage.name);
  runEvent(ledger, at, "run.rejected", `run ${run.id} rejected by the operator at stage ${stage.name}`, run.id, stage.name);
}

/**
 * R10 with S11: a run whose owner is gone is taken up by the process `pid`. A stage that was running
 * goes back to pending, marked as interrupted, and is started again from there. Says whether the run
 * was taken up: one that changed between the look and this transaction is left for the next look.
 */
export function resumeRun(ledger: Ledger, run: Run, pid: number, at: string): boolean {
  const now = runById(ledger, run.id);
  if (now === undefined || now.status !== "running" || now.owner !== run.owner || now.heartbeatAt !== run.heartbeatAt) return false;
  const interrupted: string[] = [];
  for (const stage of stagesIn(ledger, run.id)) {
    if (stage.status !== "running") continue;
    changeStage(ledger, run.id, stage.name, { status: "pending", endedAt: at, error: INTERRUPTED });
    interrupted.push(stage.name);
  }
  changeRun(ledger, run.id, { owner: pid, heartbeatAt: at });
  runEvent(ledger, at, "run.resumed", `run ${run.id} resumes after a restart: ${interrupted.join(", ") || "between stages"} was interrupted`, run.id);
  return true;
}
