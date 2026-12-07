// The gate (§6.3.8): a run waits for the operator and gives the pipeline up; the operator continues,
// rejects or cancels it, by a command or on the board; and a retried run passes a gate it passed.
// With it: what the engine tells of a change, and what it does not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { cancelRun, continueRun, rejectRun, retryRun, runView } from "../../src/pipeline/index.ts";
import type { Run } from "../../src/pipeline/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { failForGood, gate, jobStage, MINUTE, pipelineFile, rig, stepStage } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** Two pipelines: one behind a gate, and one of a job stage alone. */
const GATED = {
  pipelines: [
    { id: "brief", title: "A brief", stages: [gate("ok"), jobStage("draft")] },
    { id: "notes", title: "Notes", stages: [jobStage("notes")] },
  ],
};
/** A gate, then two job stages. */
const THREE = pipelineFile([gate("ok"), jobStage("draft"), jobStage("notes")]);

/** Starts the first pipeline and waits until the run waits at its gate. */
async function atTheGate(r: Rig): Promise<Run> {
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "waiting", "the run to wait at the gate");
  return run;
}

test("18. an operator stage opens one to-do, the stage and the run wait, and the engine starts the next queued run", async (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  const first = r.start("brief");
  r.world.clock.advance(MINUTE);
  const second = r.start("notes");
  const engine = r.engine();
  await engine.start();
  await until(() => r.run(first)?.status === "waiting", "the first run to wait at the gate");
  await until(() => r.run(second)?.status === "running", "the next queued run to start");
  const todo = r.todos()[0];
  assert.deepEqual([r.todos().length, todo.kind, todo.status, todo.title, todo.task, todo.origin, todo.note, todo.onceKey], [
    1,
    "todo",
    "open",
    "Approve the ok",
    ["Approve the ok"],
    "pipeline",
    "run r-1 waits at stage ok",
    "stage:r-1:ok",
  ]);
  const stage = r.stage("ok", first);
  assert.deepEqual([stage.status, stage.jobId, stage.attempts, stage.startedAt], ["waiting", todo.id, 1, iso(r.t0 + MINUTE)]);
  // A waiting run holds no pipeline: it has no owner, beats no more, and names what it waits for.
  assert.deepEqual([r.run(first)?.waitingFor, r.run(first)?.owner, r.run(first)?.heartbeatAt], [todo.id, null, null]);
  assert.deepEqual(engine.following(), [second.id]);
  // The next look drives the run it claimed: the tick of its stage is made then, and not before.
  await until(() => r.ticks(second, "notes").length === 1, "the tick of the next run's stage");
  assert.deepEqual(r.messages().slice(2, 8), [
    "run r-1 started",
    "stage ok started (attempt 1)",
    `${todo.id} opened for the operator: Approve the ok (pipeline)`,
    `stage ok waits for the operator (to-do ${todo.id})`,
    "run r-1 waits for the operator at stage ok",
    "run r-2 started",
  ]);
  // Look after look, the to-do is not opened twice and the run stays where it is.
  await sleep(120);
  assert.deepEqual([r.todos().length, r.run(first)?.status, r.stage("ok", first).attempts], [1, "waiting", 1]);
});

test("19. continueRun: the to-do is done, the stage is done, the run is queued, and then it goes on", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([gate("ok"), jobStage("draft")]) } });
  const run = await atTheGate(r);
  const todo = r.todos()[0];
  const before = r.kinds().length;
  r.world.clock.advance(MINUTE);
  assert.equal(continueRun(r.world.ctx, r.queue, run.id).status, "queued");
  assert.deepEqual([r.queue.get(todo.id)?.status, r.stage("ok", run).status, r.stage("ok", run).endedAt], ["done", "done", iso(r.t0 + MINUTE)]);
  // 37. S7 is run.stage.done, and says continued by the operator where the others say the time.
  assert.deepEqual(r.kinds().slice(before), ["run.stage.done", "job.done", "run.continued"]);
  assert.equal(r.messages()[before], "stage ok continued by the operator");
  await until(() => r.ticks(run, "draft").length === 1, "the tick of the stage after the gate");
  assert.deepEqual([r.run(run)?.status, r.stage("draft", run).status], ["running", "running"]);
  await r.work(r.ticks(run, "draft")[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.equal(r.todos().length, 1);
});

test("20. a to-do marked done by hand continues the run within a look", async (t) => {
  const r = rig(t, { world: { pipelines: GATED } });
  const run = r.start();
  // An engine that looks when a look is due, an hour from now, and otherwise only when it is asked: so
  // that what a to-do done by hand costs is counted in looks, and in no time of the machine.
  const engine = r.engine({ lookMs: 3_600_000 });
  await engine.start();
  await until(() => r.run(run)?.status === "waiting", "the run to wait at the gate");
  r.queue.finishTodo(r.todos()[0].id, "looked good");
  // Nothing came of it before the engine's next look.
  assert.deepEqual([r.run(run)?.status, r.todos()[0].status], ["waiting", "done"]);
  // Within one look: the engine continues the run, and claims it.
  engine.wake();
  await until(() => r.run(run)?.status === "running", "the run to be continued and claimed by one look");
  assert.deepEqual([r.stage("ok", run).status, r.run(run)?.waitingFor], ["done", null]);
  // The stage after the gate starts at the look after that.
  engine.wake();
  await until(() => r.ticks(run, "draft").length === 1, "the tick of the stage after the gate");
  assert.equal(r.kinds().filter((kind) => kind === "run.continued").length, 1);
});

test("21. rejectRun: the stage is rejected, the stages after it skipped, the run rejected, the to-do cancelled", async (t) => {
  const r = rig(t, { world: { pipelines: THREE } });
  const run = await atTheGate(r);
  const todo = r.todos()[0];
  const before = r.kinds().length;
  assert.equal(rejectRun(r.world.ctx, r.queue, run.id, "not good").status, "rejected");
  assert.deepEqual([r.stage("ok", run).status, r.stage("ok", run).error, r.stage("draft", run).status, r.stage("notes", run).status, r.queue.get(todo.id)?.status], [
    "rejected",
    "not good",
    "skipped",
    "skipped",
    "cancelled",
  ]);
  // 37. S10 writes no event of its own.
  assert.deepEqual(r.kinds().slice(before), ["run.stage.rejected", "run.rejected", "job.cancelled"]);
  assert.deepEqual(r.messages().slice(before), [
    "stage ok rejected by the operator: not good",
    "run r-1 rejected by the operator at stage ok",
    `${todo.id} cancelled by the operator`,
  ]);
});

test("21. … and a to-do cancelled by hand leads there too", async (t) => {
  const r = rig(t, { world: { pipelines: THREE } });
  const run = await atTheGate(r);
  await r.queue.cancel(r.todos()[0].id);
  await until(() => r.run(run)?.status === "rejected", "the run to be rejected");
  assert.deepEqual([r.stage("ok", run).status, r.stage("ok", run).error, r.stage("draft", run).status, r.stage("notes", run).status], [
    "rejected",
    "rejected by the operator",
    "skipped",
    "skipped",
  ]);
  assert.equal(r.messages().at(-1), "run r-1 rejected by the operator at stage ok");
});

test("22. a retried run passes a gate it passed: the same to-do, and none opened twice", async (t) => {
  const r = rig(t, { world: { pipelines: THREE } });
  const run = await atTheGate(r);
  continueRun(r.world.ctx, r.queue, run.id);
  await until(() => r.ticks(run, "draft").length === 1, "the tick after the gate");
  await failForGood(r, r.ticks(run, "draft")[0], "draft", "the model gave up");
  await until(() => r.run(run)?.status === "failed", "the run to fail after the gate");
  const before = r.kinds().length;
  assert.equal(retryRun(r.world.ctx, run.id).status, "queued");
  // 37. S12 writes no event of its own: the gate stays passed.
  assert.deepEqual(r.kinds().slice(before), ["run.retried"]);
  assert.deepEqual(r.stages(run).map((stage) => [stage.status, stage.attempts]), [["done", 1], ["pending", 1], ["pending", 0]]);
  await until(() => r.ticks(run, "draft").length === 2, "the new tick of the stage that failed");
  // The gate was not visited again, and the stage that failed makes a new tick (§6.3.10).
  assert.deepEqual([r.stage("ok", run).attempts, r.todos().length, r.kinds().slice(before)], [1, 1, ["run.retried", "run.started", "run.stage.started", "job.created"]]);
  assert.deepEqual(r.ticks(run, "draft").map((one) => [one.id, one.status]), [["j-2", "failed"], ["j-3", "queued"]]);
  await r.work(r.ticks(run, "draft")[1]);
  await until(() => r.ticks(run, "notes").length === 1, "the tick of the last stage");
  await r.work(r.ticks(run, "notes")[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.equal(r.todos().length, 1);
});

test("35. a tick cancelled by hand while its stage waits fails the stage and the run, and skips the stages after; a retry makes a new tick", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review")]) } });
  const run = r.start();
  await r.engine().start();
  await until(() => r.ticks(run).length === 1, "the tick");
  const tick = r.ticks(run)[0];
  await r.queue.cancel(tick.id);
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  const why = "job j-1 was cancelled: cancel the run to stop it";
  assert.deepEqual([r.stage("draft", run).error, r.stage("review", run).status, r.run(run)?.error], [why, "skipped", why]);
  assert.deepEqual(r.messages().slice(-2), [`stage draft failed: ${why}`, `run r-1 failed at stage draft: ${why}`]);
  assert.equal(retryRun(r.world.ctx, run.id).status, "queued");
  await until(() => r.ticks(run).length === 2, "the new tick");
  assert.deepEqual(r.ticks(run).map((one) => [one.id, one.status]), [["j-1", "cancelled"], ["j-2", "queued"]]);
  assert.deepEqual([r.stage("draft", run).status, r.stage("draft", run).attempts, r.stage("review", run).status], ["running", 2, "pending"]);
  await r.work(r.ticks(run)[1]);
  await until(() => r.ticks(run, "review").length === 1, "the tick of the stage after it");
  await r.work(r.ticks(run, "review")[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
});

test("a tick that is gone from the queue while its stage waits fails the stage and the run, and a retry makes a new tick", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review")]) } });
  const run = r.start();
  await r.engine().start();
  await until(() => r.ticks(run).length === 1, "the tick");
  // No queue of the kernel removes a tick while it is open: this is a row changed by hand.
  execute(r.world.ctx.ledger, "DELETE FROM jobs WHERE id = ?", [r.ticks(run)[0].id]);
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  const why = "job j-1 is not in the queue any more: the table jobs was changed by hand";
  assert.deepEqual([r.stage("draft", run).error, r.stage("review", run).status, r.run(run)?.error], [why, "skipped", why]);
  assert.deepEqual(r.messages().slice(-2), [`stage draft failed: ${why}`, `run r-1 failed at stage draft: ${why}`]);
  // Like any run that failed: a retry starts the stage again, and it makes a new tick (§6.3.10).
  assert.equal(retryRun(r.world.ctx, run.id).status, "queued");
  await until(() => r.ticks(run).length === 1, "the new tick");
  await r.work(r.ticks(run)[0]);
  await until(() => r.ticks(run, "review").length === 1, "the tick of the stage after it");
  await r.work(r.ticks(run, "review")[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual([r.stage("draft", run).attempts, r.stage("draft", run).error, r.stage("review", run).status], [2, null, "done"]);
});

test("36. a stage that failed before starts again clean, and a view gives ms from startedAt while it runs and from endedAt after", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  let calls = 0;
  let release: () => void = () => {};
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: () => {
      calls += 1;
      if (calls === 1) throw new Error("the first time it flaked");
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "failed", "the run to fail the first time");
  assert.deepEqual([r.stage("build", run).attempts, r.stage("build", run).startedAt, r.stage("build", run).endedAt, r.stage("build", run).error], [
    1,
    iso(r.t0),
    iso(r.t0),
    "the first time it flaked",
  ]);
  r.world.clock.advance(MINUTE);
  retryRun(r.world.ctx, run.id);
  await until(() => r.stage("build", run).status === "running" && r.stage("build", run).attempts === 2, "the stage to start again");
  // S2: the attempt is counted, and the error and the end of the attempt before are cleared.
  assert.deepEqual([r.stage("build", run).error, r.stage("build", run).endedAt, r.stage("build", run).startedAt], [null, null, iso(r.t0 + MINUTE)]);
  r.world.clock.advance(30_000);
  assert.equal(runView(r.world.ctx, r.run(run) as Run).stages[0].ms, 30_000);
  release();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  const done = r.run(run) as Run;
  assert.equal(runView(r.world.ctx, done).stages[0].ms, 30_000);
  assert.deepEqual([done.startedAt, done.endedAt, r.stage("build", run).activeMs], [iso(r.t0), iso(r.t0 + MINUTE + 30_000), 30_000]);
});

test("39. the engine's onChange is called once for a change, and not for a refusal, a heartbeat or a line of the log; what it returns removes it", async (t) => {
  const r = rig(t);
  const run = r.start();
  const engine = r.engine({ heartbeatMs: 1000 });
  let told = 0;
  const remove = engine.onChange(() => {
    told += 1;
  });
  await engine.start();
  // The claim is one change of the run.
  assert.equal(told, 1);
  await until(() => r.stage("draft", run).attempts === 1, "the stage to start");
  // The start of the stage, and its tick, are one change.
  assert.equal(told, 2);
  // A line of the stage's log is not a change.
  const tick = r.ticks(run)[0];
  await r.queue.lease(tick.id, "ann");
  await until(() => r.stage("draft", run).log.includes("leased by ann"), "the line of the log");
  assert.equal(told, 2);
  // A heartbeat is not a change.
  r.world.clock.advance(1200);
  await until(() => r.run(run)?.heartbeatAt === iso(r.t0 + 1200), "the heartbeat");
  assert.equal(told, 2);
  // A call that is refused changes nothing, and tells nobody.
  refusal(() => cancelRun(r.world.ctx, r.queue, "nope"), 404, "no run nope");
  refusal(() => retryRun(r.world.ctx, run.id), 409, "r-1 is running: only a failed run can be retried");
  assert.equal(told, 2);
  // A change made by a command in this process is told too (§6.17).
  cancelRun(r.world.ctx, r.queue, run.id);
  assert.equal(told, 3);
  // What it returns removes it.
  remove();
  await sleep(60);
  r.world.clock.advance(MINUTE);
  r.start();
  await until(() => r.run("r-2")?.status === "running", "the second run to be claimed");
  await sleep(60);
  assert.equal(told, 3);
});
