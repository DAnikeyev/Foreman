// A restart (§6.3.5, §6.3.13): what an engine takes up when it starts and at a look, and what it
// leaves alone; a stage that runs again and finds what it made before; a stop and a start in one
// process. The clock is the test's: a look is 20 ms of the machine, and every other moment is moved
// by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import { createEngine, createHookRegistry, stageLog } from "../../src/pipeline/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { jobStage, MINUTE, pipelineFile, rig, stepStage, writeReport } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** A pid of a process that is gone, and one of the engine that takes up after it. */
const OTHER = 101;
const MINE = 202;

/** As an engine that died left a run: claimed by `owner` (none when it is null), its first stage started, and no tick made yet. Its last heartbeat is `beat`. */
function leftBy(r: Rig, owner: number | null, beat = r.t0): string {
  const run = r.start();
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', owner = ?, startedAt = ?, heartbeatAt = ? WHERE id = ?", [owner, iso(r.t0), iso(beat), run.id]);
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'running', attempts = 1, startedAt = ? WHERE runId = ? AND position = 0", [iso(r.t0), run.id]);
  return run.id;
}

test("9. a stage whose tick is done already, as after a restart, puts no new tick in the queue", async (t) => {
  const r = rig(t);
  const run = r.start();
  const first = r.engine({ pid: OTHER, alive: () => true });
  await first.start();
  await until(() => r.ticks(run.id).length === 1, "the tick");
  const tick = r.ticks(run.id)[0];
  await first.stop();
  // The tick is done while no engine runs.
  await r.work(tick);
  assert.deepEqual([r.run(run.id)?.status, r.stage("draft").status], ["running", "running"]);
  const second = r.engine({ pid: MINE, alive: (pid) => pid !== OTHER });
  await second.start();
  assert.deepEqual([r.stage("draft").status, r.stage("draft").attempts], ["pending", 1]);
  await until(() => r.run(run.id)?.status === "done", "the run to be done");
  assert.deepEqual([r.ticks(run.id).length, r.stage("draft").status, r.stage("draft").attempts, r.stage("draft").waitedMs], [1, "done", 2, 0]);
  assert.deepEqual(r.messages().slice(-4), [
    "run r-1 resumes after a restart: draft was interrupted",
    "stage draft started (attempt 2)",
    "stage draft done in 0.0 s",
    "run r-1 is done",
  ]);
});

test("10. a stage whose tick is leased by a worker from before waits for it", async (t) => {
  const r = rig(t);
  const run = r.start();
  const first = r.engine({ pid: OTHER, alive: () => true });
  await first.start();
  await until(() => r.ticks(run.id).length === 1, "the tick");
  const tick = r.ticks(run.id)[0];
  await first.stop();
  // A worker holds the tick when an engine starts again.
  await r.queue.lease(tick.id, "bea");
  const second = r.engine({ pid: MINE, alive: (pid) => pid !== OTHER });
  await second.start();
  await until(() => r.stage("draft").attempts === 2, "the stage to be started again");
  await sleep(120);
  assert.deepEqual([r.stage("draft").status, r.stage("draft").jobId, r.run(run.id)?.status, r.ticks(run.id).length], ["running", tick.id, "running", 1]);
  assert.deepEqual(second.following(), [run.id]);
  assert.deepEqual(stageLog(r.world.ctx, run.id, "draft"), ["job j-1 queued: waiting for a worker", "job j-1 leased by bea (attempt 1)"]);
  writeReport(r.world, tick, "# The draft\n\nAll is written.\n");
  await r.queue.complete(tick.id, tick.writes[0]);
  await until(() => r.run(run.id)?.status === "done", "the run to be done");
  assert.equal(r.ticks(run.id).length, 1);
});

test("11. a restart: a running run with a dead owner is taken up, its running stage is pending and interrupted, and the run goes on to done", async (t) => {
  const r = rig(t);
  const run = leftBy(r, OTHER);
  const engine = r.engine({ pid: MINE, alive: (pid) => pid !== OTHER });
  await engine.start();
  const stage = r.stage("draft");
  assert.deepEqual([stage.status, stage.error, stage.endedAt, stage.attempts], ["pending", "interrupted: the owner is gone", iso(r.t0), 1]);
  assert.deepEqual([r.run(run)?.status, r.run(run)?.owner, r.run(run)?.heartbeatAt, engine.following()], ["running", MINE, iso(r.t0), [run]]);
  // 37. S11 writes no event of its own: the run's says it.
  assert.deepEqual(r.kinds(), ["run.queued", "run.resumed"]);
  assert.equal(r.messages()[1], "run r-1 resumes after a restart: draft was interrupted");
  await until(() => r.ticks(run).length === 1, "the tick of the stage started again");
  assert.equal(r.messages()[2], "stage draft started (attempt 2)");
  assert.equal(r.stage("draft").error, null);
  await r.work(r.ticks(run)[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual([r.stage("draft").status, r.stage("draft").attempts], ["done", 2]);
});

test("a run taken up between two stages is said to be, and goes on from the first that is not settled", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review")]) } });
  const run = leftBy(r, OTHER);
  // The first stage was done before the owner died, and the tick of the second was made.
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'done', endedAt = ? WHERE name = 'draft'", [iso(r.t0)]);
  const engine = r.engine({ pid: MINE, alive: (pid) => pid !== OTHER });
  await engine.start();
  assert.equal(r.messages().at(-1), "run r-1 resumes after a restart: between stages was interrupted");
  await until(() => r.ticks(run, "review").length === 1, "the tick of the second stage");
  assert.deepEqual([r.stage("draft").attempts, r.stage("draft").status, r.stage("review").attempts], [1, "done", 1]);
  await r.work(r.ticks(run, "review")[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
});

test("12. a run whose owner is alive and beating is left alone", async (t) => {
  const r = rig(t);
  const run = leftBy(r, OTHER);
  const engine = r.engine({ pid: MINE, alive: () => true });
  await engine.start();
  await sleep(120);
  assert.deepEqual([engine.following(), r.run(run)?.owner, r.run(run)?.heartbeatAt], [[], OTHER, iso(r.t0)]);
  assert.deepEqual(r.kinds(), ["run.queued"]);
  assert.equal(r.stage("draft").attempts, 1);
});

test("13. a heartbeat older than staleMs with a live pid: the run is taken up at the start of the engine", async (t) => {
  const r = rig(t);
  const run = leftBy(r, OTHER, r.t0 - 20 * MINUTE);
  const engine = r.engine({ pid: MINE, alive: () => true });
  await engine.start();
  assert.deepEqual([r.run(run)?.owner, r.run(run)?.heartbeatAt, engine.following()], [MINE, iso(r.t0), [run]]);
  assert.equal(r.messages().at(-1), "run r-1 resumes after a restart: draft was interrupted");
});

test("13. … and at the next look of an engine that is up and follows nothing", async (t) => {
  const r = rig(t);
  const run = leftBy(r, OTHER);
  const engine = r.engine({ pid: MINE, alive: () => true });
  await engine.start();
  // Alive and beating: left alone.
  assert.deepEqual(engine.following(), []);
  // Ten minutes without a beat is gone (DEFAULT_STALE_MS), whoever has the pid.
  r.world.clock.advance(10 * MINUTE);
  await until(() => engine.following().length === 1, "the run to be taken up");
  assert.equal(r.run(run)?.owner, MINE);
  assert.ok(r.messages().includes("run r-1 resumes after a restart: draft was interrupted"));
});

test("a run without any owner is taken up too", async (t) => {
  const r = rig(t);
  const run = leftBy(r, null);
  const engine = r.engine({ pid: MINE, alive: () => true });
  await engine.start();
  assert.deepEqual([r.run(run)?.owner, engine.following()], [MINE, [run]]);
});

test("a stop and a start in one process: the next engine takes the run up at once, though its owner is alive and its beat is fresh", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  let passes = 0;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ control }) => {
      passes += 1;
      // The first pass waits a minute, which a halt ends early (§6.3.5).
      if (passes === 1) await control.sleep(60_000);
    },
  });
  const run = r.start();
  const first = r.engine();
  await first.start();
  await until(() => r.stage("build", run.id).attempts === 1, "the step to run");
  await first.stop();
  // The rows are left as they are: the run stays running, with the pid of this very process and a beat that is not old.
  assert.deepEqual([r.run(run.id)?.status, r.run(run.id)?.owner, r.run(run.id)?.heartbeatAt, first.following()], ["running", process.pid, iso(r.t0), []]);
  const second = r.engine();
  await second.start();
  assert.deepEqual([second.following(), r.run(run.id)?.owner, r.run(run.id)?.heartbeatAt], [[run.id], process.pid, iso(r.t0)]);
  assert.equal(r.messages().at(-1), "run r-1 resumes after a restart: build was interrupted");
  // The second pass finds its work done and returns: a step is written to be idempotent (§6.3.11).
  await until(() => r.run(run.id)?.status === "done", "the run to be done");
  assert.deepEqual([passes, r.stage("build", run.id).status, r.stage("build", run.id).attempts], [2, "done", 2]);
});

test("two engines on one ledger in one process: the one that follows nothing leaves alone the run the other follows", async (t) => {
  const r = rig(t);
  const run = r.start();
  const first = r.engine();
  await first.start();
  await until(() => r.ticks(run.id).length === 1, "the tick");
  const second = r.engine();
  await second.start();
  await sleep(120);
  assert.deepEqual([first.following(), second.following(), r.stage("draft", run.id).attempts, r.ticks(run.id).length], [[run.id], [], 1, 1]);
  assert.equal(r.messages().some((line) => line.includes("resumes")), false);
  // The same through a second connection to the file: what a test makes of another process is one process all the same.
  const other = r.world.reopen();
  const third = createEngine(other, { queue: createQueue(other), steps: r.steps, hooks: createHookRegistry(), lookMs: 20 });
  t.after(() => third.stop());
  await third.start();
  await sleep(120);
  assert.deepEqual([first.following(), third.following(), r.stage("draft", run.id).attempts], [[run.id], [], 1]);
  await third.stop();
  await r.work(r.ticks(run.id)[0]);
  await until(() => r.run(run.id)?.status === "done", "the run to be done");
  assert.equal(r.stage("draft", run.id).attempts, 1);
});
