// The engine (§6.3.5): what it claims and when, how a run of job stages goes on, and what a run
// refused at its claim comes to. What it takes up after a restart is in restart.test.ts. The clock is
// the test's: a look is 20 ms of the machine, and every other moment is moved by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import { cancelRun, stageLog } from "../../src/pipeline/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { failForGood, gate, HOUR, jobStage, MINUTE, pipelineFile, rig, stepStage, writeReport } from "./helpers/rig.ts";

test("6. the engine claims one run at a time, the oldest first", async (t) => {
  const r = rig(t);
  const first = r.start();
  r.world.clock.advance(MINUTE);
  const second = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.run(first.id)?.status === "running" && r.ticks(first.id).length === 1, "the first run to be claimed, and its tick made");
  assert.deepEqual(engine.following(), [first.id]);
  assert.deepEqual([r.run(first.id)?.owner, r.run(first.id)?.startedAt, r.run(first.id)?.heartbeatAt], [process.pid, iso(r.t0 + MINUTE), iso(r.t0 + MINUTE)]);
  assert.deepEqual([r.run(second.id)?.status, r.run(second.id)?.owner], ["queued", null]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.queued", "run.started", "run.stage.started", "job.created"]);
  // A worker holds the tick of the first run: the second run waits.
  const tick = r.ticks(first.id)[0];
  await r.queue.lease(tick.id, "ann");
  await sleep(120);
  assert.equal(r.run(second.id)?.status, "queued");
  // The first run ends, and the second is claimed.
  writeReport(r.world, tick, "# The draft\n\nAll is written.\n");
  await r.queue.complete(tick.id, tick.writes[0]);
  await until(() => r.run(first.id)?.status === "done", "the first run to be done");
  await until(() => r.run(second.id)?.status === "running", "the second run to be claimed");
  assert.deepEqual(engine.following(), [second.id]);
  assert.deepEqual([r.run(second.id)?.startedAt, r.stage("draft", first.id).status], [iso(r.t0 + MINUTE), "done"]);
});

test("7. a run of two job stages makes two ticks of the run, the stage and the pipeline; a worker does them, and the run is done", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review", { reads: ["company/runs/<run>/draft.md"] })]) } });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.ticks(run.id, "draft").length === 1, "the tick of the first stage");
  const draft = r.ticks(run.id, "draft")[0];
  assert.deepEqual([draft.kind, draft.runId, draft.stage, draft.origin, draft.role, draft.title, draft.status, draft.task], [
    "tick",
    "r-1",
    "draft",
    "pipeline",
    "writer",
    "Write the draft",
    "queued",
    ["Write the draft."],
  ]);
  // The prompt of a tick is a text; a to-do has none, and this is no to-do.
  const prompt = draft.prompt ?? "";
  assert.match(prompt, /^# Tick j-1: Write the draft$/m);
  assert.match(prompt, /^- The run this job belongs to: r-1; its stage: draft\.$/m);
  // 38. A `<run>` in a path is filled with the run's id, here and in what the tick writes.
  assert.match(prompt, /^company\/runs\/r-1\/source\.md$/m);
  assert.doesNotMatch(prompt, /<[a-z]+>/);
  assert.deepEqual(draft.writes, ["company/runs/r-1/draft.md"]);
  // Nothing of the second stage is there before the first is done.
  assert.equal(r.ticks(run.id, "review").length, 0);
  r.world.clock.advance(5 * MINUTE);
  await r.work(draft);
  await until(() => r.ticks(run.id, "review").length === 1, "the tick of the second stage");
  const review = r.ticks(run.id, "review")[0];
  assert.match(review.prompt ?? "", /^company\/runs\/r-1\/draft\.md$/m);
  assert.equal(r.stage("draft").status, "done");
  r.world.clock.advance(5 * MINUTE);
  await r.work(review);
  await until(() => r.run(run.id)?.status === "done", "the run to be done");
  assert.deepEqual(engine.following(), []);
  assert.deepEqual(
    r.stages(run.id).map((stage) => [stage.name, stage.status, stage.attempts, stage.waitedMs, stage.activeMs]),
    [
      ["draft", "done", 1, 5 * MINUTE, 0],
      ["review", "done", 1, 5 * MINUTE, 0],
    ],
  );
  assert.deepEqual(r.kinds(), [
    "run.queued",
    "run.started",
    "run.stage.started",
    "job.created",
    "job.leased",
    "job.done",
    "run.stage.done",
    "run.stage.started",
    "job.created",
    "job.leased",
    "job.done",
    "run.stage.done",
    "run.done",
  ]);
  assert.deepEqual(r.messages().filter((message) => message.startsWith("stage ") || message.startsWith("run ")), [
    "run r-1 queued (operator): brief",
    "run r-1 started",
    "stage draft started (attempt 1)",
    "stage draft done in 300.0 s",
    "stage review started (attempt 1)",
    "stage review done in 300.0 s",
    "run r-1 is done",
  ]);
});

test("8. a tick that fails for good fails its stage with the tick's error, the run with it, and skips the stages after it", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review")]) } });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.ticks(run.id).length === 1, "the tick");
  await failForGood(r, r.ticks(run.id)[0], "draft", "the model gave up");
  await until(() => r.run(run.id)?.status === "failed", "the run to fail");
  const why = "job j-1 failed: after 3 attempts: the model gave up";
  assert.deepEqual([r.stage("draft").status, r.stage("draft").error, r.stage("review").status, r.run(run.id)?.error], ["failed", why, "skipped", why]);
  // 37. S10 writes no event of its own: the failure is told, and the skipped stage is not.
  assert.deepEqual(r.kinds().slice(-2), ["run.stage.failed", "run.failed"]);
  assert.deepEqual(r.messages().slice(-2), [`stage draft failed: ${why}`, `run r-1 failed at stage draft: ${why}`]);
  assert.deepEqual(engine.following(), []);
  // Each change of the tick's status is a line of the stage's log (§6.3.2).
  assert.deepEqual(stageLog(r.world.ctx, run.id, "draft"), [
    "job j-1 queued: waiting for a worker",
    "job j-1 leased by ann (attempt 1)",
    `job j-1 back in the queue, next attempt at ${iso(r.t0 + MINUTE)} (after 1 attempt: the model gave up)`,
    "job j-1 leased by ann (attempt 2)",
    `job j-1 back in the queue, next attempt at ${iso(r.t0 + 6 * MINUTE)} (after 2 attempts: the model gave up)`,
    "job j-1 leased by ann (attempt 3)",
    "job j-1 failed: after 3 attempts: the model gave up",
  ]);
});

test("15. a job stage that waits for its tick for hours, longer than any limit of a step, is not failed, and waitedMs says how long", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 1), jobStage("draft")]) } });
  r.steps.add({ id: "mod:build", title: "Build", effect: "internal", run: () => {} });
  const run = r.start();
  const engine = r.engine();
  await engine.start();
  await until(() => r.ticks(run).length === 1, "the tick");
  r.world.clock.advance(3 * HOUR);
  await sleep(150);
  assert.deepEqual([r.run(run)?.status, r.stage("draft").status, r.stage("draft").error, r.stage("draft").limitMinutes], ["running", "running", null, null]);
  await r.work(r.ticks(run)[0]);
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual([r.stage("draft").status, r.stage("draft").waitedMs, r.stage("build").activeMs], ["done", 3 * HOUR, 0]);
});

test("34. a run whose pipeline is refused with the steps at the claim fails before any stage starts, and the engine goes on to the next queued run", async (t) => {
  const r = rig(t, {
    world: {
      pipelines: {
        pipelines: [
          { id: "build", title: "A build", stages: [jobStage("draft"), stepStage("publish", "site:publish")] },
          { id: "notes", title: "Notes", stages: [jobStage("notes")] },
        ],
      },
    },
  });
  const first = r.start("build");
  r.world.clock.advance(MINUTE);
  const second = r.start("notes");
  // The step is registered after the runs were queued, and it acts outside the company folder (§6.3.11).
  r.steps.add({ id: "site:publish", title: "Publish the site", effect: "external", run: () => {} });
  const engine = r.engine();
  await engine.start();
  const why = 'company/config/pipeline.json: pipelines[0].stages[1]: the step "site:publish" acts outside the company folder, so an operator stage must come before it';
  assert.deepEqual([r.run(first.id)?.status, r.run(first.id)?.error, r.run(first.id)?.owner], ["failed", why, null]);
  assert.deepEqual(r.stages(first.id).map((stage) => [stage.status, stage.attempts]), [["skipped", 0], ["skipped", 0]]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.queued", "run.failed", "run.started"]);
  assert.equal(r.messages()[2], `run r-1 failed at stage draft: ${why}`);
  assert.deepEqual(r.events()[2].data, { run: "r-1", stage: "draft" });
  // The engine went on: the next queued run is claimed, and its stage starts.
  assert.deepEqual(engine.following(), [second.id]);
  await until(() => r.ticks(second.id).length === 1, "the tick of the next run");
  assert.equal(r.run(first.id)?.status, "failed");
});

test("a run cancelled between the look and the claim is left as it is: the engine writes nothing, and no event", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build")]) } });
  r.steps.add({ id: "mod:build", title: "Build", effect: "internal", run: () => {} });
  const run = r.start();
  const other = r.world.reopen();
  // The cancellation comes while the engine checks the pipeline of the run, before the transaction of the claim.
  let cancelled = false;
  const racing = new Proxy(r.steps, {
    get(target, property) {
      if (property === "get") {
        return (id: string) => {
          if (!cancelled) {
            cancelled = true;
            cancelRun(other, createQueue(other), run.id);
          }
          return target.get(id);
        };
      }
      return Reflect.get(target, property);
    },
  });
  const engine = r.engine({ steps: racing });
  await engine.start();
  await sleep(120);
  // What the log holds is what the canceller wrote, and nothing of the engine.
  assert.deepEqual([cancelled, r.run(run.id)?.status, engine.following(), r.kinds()], [true, "cancelled", [], ["run.queued", "run.cancelled"]]);
});

test("a fault of the engine's own, outside the work of a stage, fails the run with its message", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([gate("ok"), jobStage("draft")]) } });
  const run = r.start();
  // A to-do that cannot be opened: nothing a stage did.
  const broken = new Proxy(r.queue, {
    get(target, property) {
      if (property === "openTodo") {
        return () => {
          throw new Error("the disk is full");
        };
      }
      return Reflect.get(target, property);
    },
  });
  const engine = r.engine({ queue: broken });
  await engine.start();
  await until(() => r.run(run.id)?.status === "failed", "the run to fail");
  assert.deepEqual([r.run(run.id)?.error, r.stage("ok").status, r.stage("ok").attempts, r.stage("draft").status], ["the disk is full", "skipped", 0, "skipped"]);
  assert.deepEqual(r.kinds(), ["run.queued", "run.started", "run.failed"]);
  assert.equal(r.messages()[2], "run r-1 failed at stage ok: the disk is full");
  await sleep(80);
  assert.deepEqual(engine.following(), []);
});

test("a job stage whose role is gone before the claim fails the run at the claim, with what the roles say", async (t) => {
  const r = rig(t);
  const run = r.start();
  r.write("company/config/roles.json", JSON.stringify({ roles: [] }));
  await r.engine().start();
  assert.deepEqual([r.run(run.id)?.status, r.run(run.id)?.error], ["failed", 'pipeline brief, stage draft: there is no role "writer" in company/config/roles.json']);
  assert.deepEqual(r.stages(run.id).map((stage) => [stage.status, stage.attempts]), [["skipped", 0]]);
  assert.equal(r.ticks(run.id).length, 0);
  assert.deepEqual(r.kinds(), ["run.queued", "run.failed"]);
});
