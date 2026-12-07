// The commands of the operator on a run (§6.3.3) and the readers, with no engine: start, continue,
// reject, retry, cancel, the views and the log of a stage. A run is put in a state by hand where an
// engine would be needed to get there: what is checked here is what the command makes of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { cancelRun, continueRun, getRun, listRuns, rejectRun, retryRun, runView, runViews, stageLog, stagesOf } from "../../src/pipeline/index.ts";
import type { Run } from "../../src/pipeline/index.ts";
import { configError, refusal } from "../core/helpers/check.ts";
import { gate, jobStage, MINUTE, pipelineFile, rig, stepStage } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const FRESH = [0, 0, null, null, null, "", null] as const;
const QUEUED: Run = {
  id: "r-1",
  pipeline: "brief",
  status: "queued",
  origin: "operator",
  createdAt: "",
  startedAt: null,
  endedAt: null,
  error: null,
  owner: null,
  heartbeatAt: null,
  waitingFor: null,
};

/** A company with a gate and then a job stage. */
const GATED = pipelineFile([gate("ok"), jobStage("draft")]);

/** The first run of the rig at its gate, waiting, as an engine leaves it (S2, S4, R5): its to-do is open. Gives the to-do. */
function waitingAt(r: Rig, stage: string): Job {
  const run = r.run() as Run;
  const todo = r.queue.openTodo({ title: `Approve the ${stage}`, origin: "pipeline", note: `run ${run.id} waits at stage ${stage}`, onceKey: `stage:${run.id}:${stage}` });
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'waiting', jobId = ?, attempts = 1 WHERE runId = ? AND name = ?", [todo.id, run.id, stage]);
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'waiting', waitingFor = ? WHERE id = ?", [todo.id, run.id]);
  return todo;
}

test("3. startRun queues the run, with a pending row for each stage, and writes run.queued", (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), stepStage("build", "mod:build", 5), gate("ok")]) } });
  r.world.clock.advance(1000);
  const run = r.start();
  assert.deepEqual(run, { ...QUEUED, createdAt: iso(r.t0 + 1000) });
  const stages = stagesOf(r.world.ctx, "r-1");
  assert.deepEqual(
    stages.map((stage) => [stage.name, stage.title, stage.kind, stage.status, stage.position, stage.attempts, stage.limitMinutes]),
    [
      ["draft", "Write the draft", "job", "pending", 0, 0, null],
      ["build", "Run the build", "step", "pending", 1, 0, 5],
      ["ok", "Approve the ok", "operator", "pending", 2, 0, null],
    ],
  );
  for (const stage of stages) {
    assert.equal(stage.runId, "r-1");
    assert.deepEqual([stage.activeMs, stage.waitedMs, stage.startedAt, stage.endedAt, stage.error, stage.log, stage.jobId], FRESH);
  }
  assert.deepEqual(r.kinds(), ["run.queued"]);
  assert.equal(r.messages()[0], "run r-1 queued (operator): brief");
  assert.deepEqual([r.events()[0].runId, r.events()[0].data], ["r-1", { run: "r-1" }]);
  // A second run has the next id; a run of the routine is of the timer.
  r.world.clock.advance(MINUTE);
  assert.equal(r.start(undefined, "timer").id, "r-2");
  assert.equal(r.messages()[1], "run r-2 queued (timer): brief");
});

test("a pipeline is named to be started; 5. an unknown pipeline and a role that is not are the two refusals", (t) => {
  const r = rig(t, {
    world: {
      pipelines: {
        pipelines: [
          { id: "brief", title: "A brief", stages: [jobStage("draft")] },
          { id: "notes", title: "Notes", stages: [jobStage("notes", { role: "nobody" })] },
        ],
      },
    },
  });
  assert.equal(r.start("brief").pipeline, "brief");
  refusal(() => r.start("nope"), 404, 'no pipeline "nope": the pipelines are brief, notes');
  refusal(() => r.start("notes"), 400, 'pipeline notes, stage notes: there is no role "nobody" in company/config/roles.json');
  r.write("company/config/pipeline.json", "{ not json");
  configError(() => r.start("brief"), /^company\/config\/pipeline\.json: the file does not hold JSON \(/);
  // A refusal writes nothing: only the first run is there.
  assert.deepEqual(listRuns(r.world.ctx).map((one) => [one.id, one.pipeline]), [["r-1", "brief"]]);
  assert.deepEqual(getRun(r.world.ctx, "nope"), undefined);
});

test("with no pipeline.json there is no pipeline to start, and the message says so", (t) => {
  const r = rig(t, { world: { pipelines: undefined } });
  refusal(() => r.start(), 404, "there is no pipeline to start: company/config/pipeline.json holds none");
});

test("4. a second run while one is running is queued, and not refused", (t) => {
  const r = rig(t);
  const first = r.start();
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', owner = 4242, startedAt = ? WHERE id = ?", [iso(r.t0), first.id]);
  r.world.clock.advance(MINUTE);
  const second = r.start();
  assert.equal(second.status, "queued");
  assert.equal(second.id, "r-2");
  assert.deepEqual(listRuns(r.world.ctx).map((run) => [run.id, run.status]), [["r-2", "queued"], ["r-1", "running"]]);
});

test("continueRun continues a waiting run: the stage is done (S7), the to-do is done, the run is queued (R6)", (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  r.start();
  const todo = waitingAt(r, "ok");
  r.world.clock.advance(MINUTE);
  const run = continueRun(r.world.ctx, r.queue, "r-1");
  assert.deepEqual([run.status, run.waitingFor, run.owner, run.error], ["queued", null, null, null]);
  const stage = r.stage("ok");
  assert.deepEqual([stage.status, stage.jobId, stage.error, stage.endedAt, stage.attempts], ["done", todo.id, null, iso(r.t0 + MINUTE), 1]);
  assert.equal(r.queue.get(todo.id)?.status, "done");
  assert.deepEqual(r.kinds(), ["run.queued", "job.opened", "run.stage.done", "job.done", "run.continued"]);
  assert.equal(r.messages()[2], "stage ok continued by the operator");
  assert.equal(r.messages()[4], "run r-1 continues after the operator");
  assert.deepEqual(r.stages().map((stage) => stage.status), ["done", "pending"]);
  // Not waiting any more: refused, and nothing more is written.
  refusal(() => continueRun(r.world.ctx, r.queue, "r-1"), 409, "r-1 is queued, not waiting: only a waiting run can be continued");
  refusal(() => continueRun(r.world.ctx, r.queue, "nope"), 404, "no run nope");
  assert.equal(r.kinds().length, 5);
});

test("continueRun leaves a to-do alone that the operator ended by hand", (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  r.start();
  const todo = waitingAt(r, "ok");
  r.queue.finishTodo(todo.id, "looked at it");
  continueRun(r.world.ctx, r.queue, "r-1");
  assert.equal(r.queue.get(todo.id)?.status, "done");
  // The to-do's own line was written once, by hand.
  assert.equal(r.kinds().filter((kind) => kind === "job.done").length, 1);
  assert.equal(r.run()?.status, "queued");
});

test("rejectRun rejects the run: the stage (S8), the stages after it skipped (S10), the run (R7), the to-do cancelled", (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([gate("ok"), jobStage("draft"), jobStage("notes")]) } });
  r.start();
  const todo = waitingAt(r, "ok");
  r.world.clock.advance(MINUTE);
  const run = rejectRun(r.world.ctx, r.queue, "r-1", "  not yet  ");
  assert.deepEqual([run.status, run.error, run.endedAt, run.waitingFor], ["rejected", "not yet", iso(r.t0 + MINUTE), null]);
  assert.deepEqual([r.stage("ok").status, r.stage("ok").error, r.stage("draft").status, r.stage("notes").status], ["rejected", "not yet", "skipped", "skipped"]);
  assert.equal(r.queue.get(todo.id)?.status, "cancelled");
  assert.deepEqual(r.kinds(), ["run.queued", "job.opened", "run.stage.rejected", "run.rejected", "job.cancelled"]);
  assert.deepEqual(r.messages().slice(2), [
    "stage ok rejected by the operator: not yet",
    "run r-1 rejected by the operator at stage ok",
    `${todo.id} cancelled by the operator`,
  ]);
  assert.deepEqual([r.events()[2].message, r.events()[2].data], ["stage ok rejected by the operator: not yet", { run: "r-1", stage: "ok" }]);
});

test("rejectRun without a note says what the contract says, and is refused on a run that is not waiting", (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  r.start();
  waitingAt(r, "ok");
  const run = rejectRun(r.world.ctx, r.queue, "r-1", "   ");
  assert.deepEqual([run.status, run.error, r.stage("ok").error], ["rejected", "rejected by the operator", "rejected by the operator"]);
  assert.equal(r.messages()[2], "stage ok rejected by the operator");
  refusal(() => rejectRun(r.world.ctx, r.queue, "r-1"), 409, "r-1 is rejected, not waiting: only a waiting run can be rejected");
  refusal(() => rejectRun(r.world.ctx, r.queue, "nope", "x"), 404, "no run nope");
});

test("24. cancelRun on a waiting run (S9) and on a queued run (S10); on a run that ended it is refused", (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  const first = r.start();
  const todo = waitingAt(r, "ok");
  r.world.clock.advance(MINUTE);
  const run = cancelRun(r.world.ctx, r.queue, first.id);
  assert.deepEqual([run.status, run.error, run.endedAt, run.waitingFor, run.owner], ["cancelled", "cancelled by the operator", iso(r.t0 + MINUTE), null, null]);
  assert.deepEqual([r.stage("ok").status, r.stage("ok").error, r.stage("ok").jobId, r.stage("draft").status], ["cancelled", "cancelled by the operator", todo.id, "skipped"]);
  assert.equal(r.queue.get(todo.id)?.status, "cancelled");
  assert.deepEqual(r.kinds(), ["run.queued", "job.opened", "run.stage.cancelled", "job.cancelled", "run.cancelled"]);
  assert.deepEqual(r.messages().slice(2), ["stage ok cancelled by the operator", `${todo.id} cancelled by the operator`, "run r-1 cancelled by the operator"]);
  // A run that ended: refused, and nothing is written.
  refusal(() => cancelRun(r.world.ctx, r.queue, "r-1"), 409, "r-1 is cancelled: only a queued, running or waiting run can be cancelled");
  refusal(() => cancelRun(r.world.ctx, r.queue, "nope"), 404, "no run nope");
  assert.equal(r.kinds().length, 5);
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'done' WHERE id = 'r-1'");
  refusal(() => cancelRun(r.world.ctx, r.queue, "r-1"), 409, "r-1 is done: only a queued, running or waiting run can be cancelled");

  // A queued run: every stage is skipped, and no stage is ended any other way.
  r.world.clock.advance(MINUTE);
  const queued = r.start();
  cancelRun(r.world.ctx, r.queue, queued.id);
  assert.deepEqual(r.stages(queued.id).map((stage) => stage.status), ["skipped", "skipped"]);
  assert.deepEqual(r.kinds().slice(5), ["run.queued", "run.cancelled"]);
});

test("cancelRun on a run whose stage is running writes the stage cancelled itself (S6)", (t) => {
  const r = rig(t);
  const run = r.start();
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'running', attempts = 1, startedAt = ? WHERE runId = ?", [iso(r.t0), run.id]);
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', owner = 4242 WHERE id = ?", [run.id]);
  r.world.clock.advance(30_000);
  cancelRun(r.world.ctx, r.queue, run.id);
  const stage = r.stage("draft");
  assert.deepEqual([stage.status, stage.error, stage.endedAt, stage.attempts, stage.waitedMs], ["cancelled", "cancelled by the operator", iso(r.t0 + 30_000), 1, 30_000]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.stage.cancelled", "run.cancelled"]);
});

test("25. retryRun takes a failed run back to queued: the failed and the skipped stages are pending (S12)", (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("notes"), gate("ok")]) } });
  const run = r.start();
  const ended = iso(r.t0 + MINUTE);
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'failed', attempts = 1, error = 'the model gave up', startedAt = ?, endedAt = ? WHERE name = 'draft'", [
    iso(r.t0),
    ended,
  ]);
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'skipped' WHERE name <> 'draft'");
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'failed', startedAt = ?, endedAt = ?, error = 'the model gave up' WHERE id = ?", [iso(r.t0), ended, run.id]);
  refusal(() => retryRun(r.world.ctx, "nope"), 404, "no run nope");
  const retried = retryRun(r.world.ctx, run.id);
  assert.deepEqual([retried.status, retried.endedAt, retried.error, retried.startedAt], ["queued", null, null, iso(r.t0)]);
  // What went wrong stays on the stage until it starts again (S2).
  assert.deepEqual(
    r.stages().map((stage) => [stage.status, stage.attempts, stage.error, stage.endedAt]),
    [
      ["pending", 1, "the model gave up", ended],
      ["pending", 0, null, null],
      ["pending", 0, null, null],
    ],
  );
  assert.deepEqual(r.kinds(), ["run.queued", "run.retried"]);
  assert.equal(r.messages()[1], "run r-1 retried by the operator");
  refusal(() => retryRun(r.world.ctx, "r-1"), 409, "r-1 is queued: only a failed run can be retried");
});

test("the readers: the newest runs first, a view without the whole log, and the log of a stage by name", (t) => {
  const r = rig(t);
  const run = r.start();
  r.world.clock.advance(MINUTE);
  r.start();
  r.world.clock.advance(MINUTE);
  r.start();
  assert.deepEqual(listRuns(r.world.ctx).map((one) => one.id), ["r-3", "r-2", "r-1"]);
  assert.deepEqual(listRuns(r.world.ctx, 2).map((one) => one.id), ["r-3", "r-2"]);
  assert.deepEqual(runViews(r.world.ctx, 1).map((one) => [one.id, one.stages.length]), [["r-3", 1]]);
  assert.deepEqual(stagesOf(r.world.ctx, "nope"), []);

  // A stage that runs since ten seconds, with more lines than a view shows.
  const lines = Array.from({ length: 45 }, (_, at) => `line ${at + 1}`);
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'running', attempts = 1, startedAt = ?, log = ? WHERE runId = ?", [iso(r.t0 + 2 * MINUTE + 10_000), lines.join("\n"), run.id]);
  r.world.clock.advance(30_000);
  const view = runView(r.world.ctx, r.run() as Run);
  assert.equal(view.stages.length, 1);
  assert.equal("log" in view.stages[0], false);
  assert.deepEqual(view.stages[0].logLines, lines.slice(5));
  // While the stage runs, from `startedAt` to now: ten seconds after it started, and the clock thirty seconds on.
  assert.equal(view.stages[0].ms, 20_000);
  execute(r.world.ctx.ledger, "UPDATE stages SET endedAt = ? WHERE runId = ?", [iso(r.t0 + 2 * MINUTE + 25_000), run.id]);
  assert.equal(runView(r.world.ctx, r.run() as Run).stages[0].ms, 15_000);
  assert.deepEqual(stageLog(r.world.ctx, run.id, "draft"), lines);
  assert.deepEqual(stageLog(r.world.ctx, "r-2", "draft"), []);
  // 36. A stage that never started has no time.
  assert.equal(runViews(r.world.ctx).find((one) => one.id === "r-2")?.stages[0].ms, null);
  refusal(() => stageLog(r.world.ctx, "nope", "draft"), 404, "no run nope");
  refusal(() => stageLog(r.world.ctx, run.id, "ghost"), 404, "no stage ghost in run r-1");
});
