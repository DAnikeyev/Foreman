// A step (§6.3.6, §6.3.11): the code a module registered, run under a control that measures the limit
// of the stage's own work and stops the step; what one that exceeds its limit, throws, halts itself or
// is not registered does. What a cancel and a stop make of a step is in stop.test.ts, and its log in
// log.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { retryRun, stageLog, StageHalt } from "../../src/pipeline/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { jobStage, pipelineFile, rig, stepStage } from "./helpers/rig.ts";

/** What a stage of one minute says when its step exceeds the limit (§6.3.6). */
const TIMED_OUT = "stage build timed out: it exceeded its limit of 1 min of its own work";

test("14. a step that exceeds its limit is halted, its stage fails with the message of §6.3.6, and activeMs says how long it worked", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 1)]) } });
  const halts: StageHalt[] = [];
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ control }) => {
      try {
        // Twenty seconds of work between two asks: the third ask is past the minute.
        for (let at = 0; at < 100; at += 1) {
          r.world.clock.advance(20_000);
          await control.sleep(1);
        }
      } catch (error) {
        halts.push(error as StageHalt);
        throw error;
      }
    },
  });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  assert.deepEqual([halts.length, halts[0].name, halts[0].reason, halts[0].message], [1, "StageHalt", "timeout", TIMED_OUT]);
  const stage = r.stage("build", run);
  assert.deepEqual([stage.status, stage.error, stage.attempts, stage.activeMs, stage.limitMinutes], ["failed", TIMED_OUT, 1, 60_000, 1]);
  assert.equal(r.run(run)?.error, TIMED_OUT);
  assert.deepEqual(r.messages().slice(-2), [`stage build failed: ${TIMED_OUT}`, `run r-1 failed at stage build: ${TIMED_OUT}`]);
  assert.deepEqual(engine.following(), []);
});

test("the limit is looked at when the step returns, for one that never asked", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 1)]) } });
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: ({ control }) => {
      // Eighty seconds of work by the clock, and not one ask.
      for (let at = 0; at < 4; at += 1) r.world.clock.advance(20_000);
      assert.equal(control.stopping, false);
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  assert.deepEqual([r.stage("build", run).error, r.stage("build", run).activeMs], [TIMED_OUT, 80_000]);
});

test("a step that neither asks nor returns is stopped by the engine's look: its stage fails when a look sees the limit exceeded", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 1)]) } });
  r.steps.add({ id: "mod:build", title: "Build", effect: "internal", run: () => new Promise<void>(() => {}) });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.stage("build", run).status === "running", "the step to run");
  // Under the limit the stage runs on.
  r.world.clock.advance(59_000);
  await sleep(80);
  assert.equal(r.run(run)?.status, "running");
  r.world.clock.advance(1000);
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  assert.deepEqual([r.stage("build", run).error, r.stage("build", run).activeMs, engine.following()], [TIMED_OUT, 60_000, []]);
  assert.deepEqual(r.messages().slice(-2), [`stage build failed: ${TIMED_OUT}`, `run r-1 failed at stage build: ${TIMED_OUT}`]);
});

test("16. a step that throws fails its stage with the step's message, and the run with it", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build"), jobStage("draft")]) } });
  // Thrown before the step returns anything: the same as a rejection of what it returned.
  r.steps.add({ id: "mod:build", title: "Build", effect: "internal", run: () => { throw new Error("the disk is full"); } });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  assert.deepEqual([r.stage("build", run).status, r.stage("build", run).error, r.stage("draft", run).status, r.run(run)?.error], [
    "failed",
    "the disk is full",
    "skipped",
    "the disk is full",
  ]);
  assert.deepEqual(r.messages().slice(-2), ["stage build failed: the disk is full", "run r-1 failed at stage build: the disk is full"]);
});

test("a step that halts itself and returns fails its stage with what the halt says", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 5)]) } });
  let told: StageHalt | undefined;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: ({ control, log }) => {
      log("the tool is missing");
      // A step that cannot go on says so itself: the halt is asked, and the step returns without throwing.
      control.halt("stop", "the build saw that its tool is missing");
      assert.equal(control.stopping, true);
      log("the step ends");
      try {
        control.check();
      } catch (error) {
        told = error as StageHalt;
      }
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  // The step is told of the halt as of any other: its reason and its message.
  assert.deepEqual([told?.name, told?.reason, told?.message], ["StageHalt", "stop", "the build saw that its tool is missing"]);
  assert.deepEqual([r.stage("build", run).status, r.stage("build", run).error, r.stage("build", run).attempts], ["failed", "the build saw that its tool is missing", 1]);
  assert.equal(r.run(run)?.error, "the build saw that its tool is missing");
  // What the step logged before and after the halt is its log all the same.
  assert.deepEqual(stageLog(r.world.ctx, run.id, "build"), ["the tool is missing", "the step ends"]);
  assert.deepEqual(r.messages().slice(-2), [
    "stage build failed: the build saw that its tool is missing",
    "run r-1 failed at stage build: the build saw that its tool is missing",
  ]);
});

test("17. a step that is not registered fails its stage with the list of those that are", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 5), jobStage("draft")]) } });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "failed", "the run to fail");
  assert.deepEqual([r.stage("build", run).status, r.stage("build", run).attempts, r.stage("build", run).error], ["failed", 1, 'no step "mod:build": the registered steps are none']);
  assert.equal(r.stage("draft", run).status, "skipped");
  assert.deepEqual(r.messages().slice(-2), [
    'stage build failed: no step "mod:build": the registered steps are none',
    'run r-1 failed at stage build: no step "mod:build": the registered steps are none',
  ]);
  // With steps registered, the list names them.
  r.steps.add({ id: "a:one", title: "One", effect: "internal", run: () => {} });
  r.steps.add({ id: "b:two", title: "Two", effect: "internal", run: () => {} });
  retryRun(r.world.ctx, run.id);
  await until(() => r.run(run)?.status === "failed" && r.stage("build", run).attempts === 2, "the run to fail again");
  assert.equal(r.stage("build", run).error, 'no step "mod:build": the registered steps are a:one, b:two');
});
