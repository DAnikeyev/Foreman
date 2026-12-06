// What a cancel and a stop make of a step that runs (§6.3.9, §6.3.5): the canceller writes the rows
// and the engine halts the step within a look; a stop of the engine halts the step, leaves the rows as
// they are, waits no longer than 5 s for a step that will not stop, and the next engine takes the run
// up. The clock is the test's: a look is 20 ms of the machine, and every other moment is moved by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createQueue } from "../../src/jobs/index.ts";
import { cancelRun, runCommand, stageLog, StageHalt } from "../../src/pipeline/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { fakeChild } from "./helpers/child.ts";
import { jobStage, pipelineFile, rig, stepStage } from "./helpers/rig.ts";

/** A pid of a process that stops, and one of the engine that takes up after it. */
const OTHER = 101;
const MINE = 202;

test("23. cancelRun on a running step: the canceller writes the rows at once, the step is halted within a look, and its child is stopped by its handle", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10), jobStage("draft")]) } });
  const child = fakeChild();
  const halts: StageHalt[] = [];
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ control }) => {
      try {
        await runCommand(control, "tool", ["--watch"], { cwd: r.world.root, spawn: () => child.process });
      } catch (error) {
        halts.push(error as StageHalt);
        throw error;
      }
    },
  });
  const run = r.start();
  // An engine that looks when a look is due, an hour from now, and otherwise only when it is asked: so
  // that what a cancel costs is counted in looks, and in no time of the machine.
  const engine = r.engine({ lookMs: 3_600_000 });
  await engine.start();
  await until(() => r.stage("build", run).status === "running", "the step to run");
  assert.deepEqual([halts.length, child.kills], [0, []]);
  // Another process cancels the run (§6.3.9).
  const other = r.world.reopen();
  cancelRun(other, createQueue(other), run.id);
  const stage = r.stage("build", run);
  assert.deepEqual([r.run(run)?.status, r.run(run)?.error, stage.status, stage.error, stage.attempts, r.stage("draft", run).status], [
    "cancelled",
    "cancelled by the operator",
    "cancelled",
    "cancelled by the operator",
    1,
    "skipped",
  ]);
  // Nothing came to the step before the engine's next look.
  assert.deepEqual([halts.length, child.kills, engine.following()], [0, [], [run.id]]);
  // Within one look: the next look gives the run up, halts the step, and stops its child.
  engine.wake();
  await until(() => halts.length === 1, "the step to be halted by one look");
  assert.deepEqual([halts[0].name, halts[0].reason, child.kills, engine.following()], ["StageHalt", "cancel", ["SIGKILL"], []]);
  await sleep(80);
  // Nothing was written to the stage after the canceller.
  const after = r.stage("build", run);
  assert.deepEqual([after.status, after.error, after.endedAt, after.log], [stage.status, stage.error, stage.endedAt, stage.log]);
  assert.deepEqual(r.events().filter((event) => event.runId === run.id).map((event) => event.kind), ["run.queued", "run.started", "run.stage.started", "run.stage.cancelled", "run.cancelled"]);
});

test("26. a cancel from another process during a step: the engine halts the step within a look, and writes nothing more to the stage", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 30)]) } });
  let lines = 0;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ log, control }) => {
      // It writes a line and sleeps, until it is told to stop.
      for (let at = 0; ; at += 1) {
        log(`line ${at}`);
        lines += 1;
        r.world.clock.advance(200);
        await control.sleep(2);
      }
    },
  });
  const run = r.start();
  // An engine that looks only when it is asked to here: what a cancel costs is counted in looks.
  const engine = r.engine({ lookMs: 3_600_000 });
  await engine.start();
  await until(() => r.stage("build", run).status === "running", "the step to run");
  // A few looks write what the step wrote so far to the row (§6.3.7).
  for (let looks = 0; looks < 12 && stageLog(r.world.ctx, run.id, "build").length < 3; looks += 1) {
    engine.wake();
    await sleep(40);
  }
  assert.ok(stageLog(r.world.ctx, run.id, "build").length >= 3, "some lines of the log were written");
  const other = r.world.reopen();
  cancelRun(other, createQueue(other), run.id);
  const written = r.stage("build", run);
  assert.equal(written.status, "cancelled");
  // Within one look the step is halted and the run given up.
  assert.deepEqual([engine.following(), lines > 0], [[run.id], true]);
  engine.wake();
  await until(() => engine.following().length === 0, "the engine to give the run up");
  // The step stopped: no line is written any more.
  await sleep(60);
  const stopped = lines;
  await sleep(80);
  assert.equal(lines, stopped);
  // And looks after that write nothing more to the stage: the row is the canceller's, whole.
  engine.wake();
  engine.wake();
  await sleep(80);
  const after = r.stage("build", run);
  assert.deepEqual([after.log, after.endedAt, after.status, after.error, after.attempts], [written.log, written.endedAt, "cancelled", "cancelled by the operator", 1]);
  assert.deepEqual(r.events().filter((event) => event.runId === run.id).map((event) => event.kind), ["run.queued", "run.started", "run.stage.started", "run.stage.cancelled", "run.cancelled"]);
});

test("27. Engine.stop(): the step is halted, its child is stopped, and the run stays running with its owner; a new engine takes it up", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  const child = fakeChild();
  const halts: StageHalt[] = [];
  let passes = 0;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    // Idempotent, as a step is written to be (§6.3.11): the second pass finds its work done.
    run: async ({ control }) => {
      passes += 1;
      if (passes > 1) return;
      try {
        await runCommand(control, "tool", ["--watch"], { cwd: r.world.root, spawn: () => child.process });
      } catch (error) {
        halts.push(error as StageHalt);
        throw error;
      }
    },
  });
  const run = r.start();
  const first = r.engine({ pid: OTHER, alive: () => true });
  await first.start();
  await until(() => r.stage("build", run).status === "running", "the step to run");
  const beat = r.run(run)?.heartbeatAt;
  await first.stop();
  assert.deepEqual([halts.length, halts[0].reason, child.kills, first.following()], [1, "stop", ["SIGKILL"], []]);
  // The rows are left as they are (§6.3.5): the run stays running, with its owner.
  assert.deepEqual([r.run(run)?.status, r.run(run)?.owner, r.run(run)?.heartbeatAt, r.stage("build", run).status, r.stage("build", run).attempts], [
    "running",
    OTHER,
    beat,
    "running",
    1,
  ]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.started", "run.stage.started"]);
  // The next start of an engine takes the run up, and the step runs again.
  const second = r.engine({ pid: MINE, alive: (pid) => pid !== OTHER });
  await second.start();
  assert.equal(r.messages().at(-1), "run r-1 resumes after a restart: build was interrupted");
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual([passes, r.stage("build", run).status, r.stage("build", run).attempts], [2, "done", 2]);
});

test("a stop waits no longer than 5 s for a step that was told to stop and goes on: its child is stopped by its handle all the same, and the rows are left as they are", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  const child = fakeChild();
  let registered = false;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: ({ control }) => {
      control.child(child.process);
      registered = true;
      // Told to stop, it asks nothing and never returns: nothing ends its code.
      return new Promise<void>(() => {});
    },
  });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => registered, "the step to run");
  // The grace of a stop is 5 s of the machine (§7.6, `Engine.stop`). The timers of the machine are faked from here, so that the test moves them by hand and waits for none: nothing that waits is asked after this.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stopped = false;
  const stopping = engine.stop().then(() => {
    stopped = true;
  });
  // The stop comes to its wait before any other task runs.
  await new Promise<void>((resolve) => setImmediate(resolve));
  // The step was told to stop at once, and its child stopped by its handle; the stop waits for the code of the step.
  assert.deepEqual([child.kills, stopped, engine.following(), r.run(run)?.status, r.stage("build", run).status], [["SIGKILL"], false, [], "running", "running"]);
  // One millisecond short of the grace: still waiting.
  t.mock.timers.tick(4999);
  await Promise.resolve();
  assert.equal(stopped, false);
  // One millisecond more, and the grace is over: the stop resolves though the step goes on.
  t.mock.timers.tick(1);
  await stopping;
  // The rows are as the stop left them (§6.3.5), and nothing was written for the step that goes on.
  assert.deepEqual([r.run(run)?.status, r.run(run)?.owner, r.stage("build", run).status, r.stage("build", run).attempts, r.stage("build", run).endedAt], [
    "running",
    process.pid,
    "running",
    1,
    null,
  ]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.started", "run.stage.started"]);
  t.mock.timers.reset();
});
