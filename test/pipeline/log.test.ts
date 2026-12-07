// The tail of a stage's log (§6.3.7): the last 400 lines, written at most every 500 ms while the stage
// runs and whole when it ends; the last 40 in a view; a line as the tail keeps it. The clock is the
// test's: a look is 20 ms of the machine, and every other moment is moved by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runView, stageLog } from "../../src/pipeline/index.ts";
import type { Run } from "../../src/pipeline/index.ts";
import { until } from "../core/helpers/world.ts";
import { pipelineFile, rig, stepStage } from "./helpers/rig.ts";

test("29. the log keeps the last 400 lines of a stage, and has every one of them when the stage ends", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  let release: () => void = () => {};
  /** Set when the step wrote its first 450 lines; the step goes on only once the test looked. */
  let reached = false;
  let looked = false;
  /** Set when the step wrote every line, and waits to be let end. */
  let waiting = false;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ log, control }) => {
      for (let at = 1; at <= 450; at += 1) {
        log(`line ${at}`);
        // Every fifty lines the clock moves past the 500 ms after which the tail is written (§6.3.7).
        if (at % 50 === 0) {
          r.world.clock.advance(600);
          await control.sleep(1);
        }
      }
      // No line and no moment of the clock until the test has read what the engine wrote so far.
      reached = true;
      while (!looked) await control.sleep(5);
      // Ten more, too close together for the engine to write in between: they reach the row when the stage ends.
      for (let at = 451; at <= 460; at += 1) log(`line ${at}`);
      await new Promise<void>((resolve) => {
        release = resolve;
        waiting = true;
      });
    },
  });
  const run = r.start();
  await r.engine().start();
  const all = Array.from({ length: 460 }, (_, at) => `line ${at + 1}`);
  const firstPass = all.slice(50, 450);
  const row = (): string => JSON.stringify(stageLog(r.world.ctx, run.id, "build"));
  // Waited for by what the row holds, and not by how many lines: a look writes the last 400 lines the step wrote then, whichever they were.
  await until(() => reached && row() === JSON.stringify(firstPass), "the row to hold the last 400 of the first 450 lines");
  // While the stage runs the row holds what was written last: the last 400 of the first 450.
  assert.deepEqual(stageLog(r.world.ctx, run.id, "build"), firstPass);
  // A view shows the last 40 (§6.3.7).
  assert.deepEqual(runView(r.world.ctx, r.run(run) as Run).stages[0].logLines, all.slice(410, 450));
  looked = true;
  // The clock stands still from here: the engine writes nothing more before the stage ends.
  await until(() => waiting, "the step to have written every line");
  assert.equal(row(), JSON.stringify(firstPass));
  release();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  // The engine writes the whole tail when the stage ends: none of the last lines is lost, and the first 60 are gone.
  assert.deepEqual(stageLog(r.world.ctx, run.id, "build"), all.slice(60));
});

test("a text with line breaks is several lines of the log, and no line is longer than the log keeps", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 5)]) } });
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: ({ log }) => {
      log("first\nsecond\r\nthird");
      // As long as a machine makes it: the output of a child can be one whole file on one line.
      log("x".repeat(5000));
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual(stageLog(r.world.ctx, run.id, "build"), ["first", "second", "third", `${"x".repeat(4000)}…`]);
});
