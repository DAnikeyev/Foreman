// What health says of the runs and of the timers (§6.20): a run whose owner is gone, a run that waits
// for the operator, a task and a run that failed, and a timer that carries an error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { deadPid } from "../core/helpers/world.ts";
import { createTimers } from "../../src/timers/index.ts";
import { codes, failForGood, failedTask, findingOf, MINUTE, noFinding, rig, STALE } from "./helpers/rig.ts";

test("7. a run running with a dead owner and nothing followed here: run.ownerless; a live owner: nothing; a heartbeat older than staleMs with a live pid: run.ownerless; a run in following: nothing", (t) => {
  const r = rig(t);
  const dead = deadPid();
  r.run("r-1", { createdAt: r.t0, owner: null });
  r.run("r-2", { createdAt: r.t0 + 1, owner: dead, heartbeatAt: r.t0 });
  // A live owner is this very process, which the machine finds as long as the test runs. Nothing here follows the run and its beat is fresh: the fourth way of §6.3.5, the pid of this very process, is the engine's alone.
  r.run("r-3", { createdAt: r.t0 + 2, owner: process.pid, heartbeatAt: r.t0 });
  r.run("r-4", { createdAt: r.t0 + 3, owner: process.pid, heartbeatAt: r.t0 - STALE });
  r.run("r-5", { createdAt: r.t0 + 4, owner: dead, heartbeatAt: r.t0 });
  const all = ["r-1", "r-2", "r-3", "r-4", "r-5"];
  // One finding a code, and the oldest run named.
  const health = r.assess({ following: ["r-5"] });
  assert.deepEqual(codes(health), ["run.ownerless"]);
  assert.deepEqual(findingOf(health, "run.ownerless"), {
    code: "run.ownerless",
    severity: "problem",
    message: "Run r-1 is marked running but its owner is gone (pid none, last heartbeat never).",
    fix: "Start the server and it resumes: foreman start",
  });
  assert.deepEqual([health.status, health.runs], ["problem", { queued: 0, running: 5, waiting: 0 }]);

  // Each on its own, by what is wrong with its owner.
  const alone = (id: string) => r.assess({ following: all.filter((one) => one !== id) });
  const says = (id: string) => findingOf(alone(id), "run.ownerless").message;
  assert.equal(says("r-2"), `Run r-2 is marked running but its owner is gone (pid ${dead}, last heartbeat ${iso(r.t0)}).`);
  assert.equal(says("r-4"), `Run r-4 is marked running but its owner is gone (pid ${process.pid}, last heartbeat ${iso(r.t0 - STALE)}).`);
  assert.equal(says("r-5"), `Run r-5 is marked running but its owner is gone (pid ${dead}, last heartbeat ${iso(r.t0)}).`, "followed here counts for nothing once the run is left alone");
  noFinding(alone("r-3"), "run.ownerless");

  // Who is alive is asked of the machine unless the input says it: a test's answer is used as it is.
  const r3 = all.filter((one) => one !== "r-3");
  assert.equal(findingOf(r.assess({ following: r3, alive: () => false }), "run.ownerless").message, `Run r-3 is marked running but its owner is gone (pid ${process.pid}, last heartbeat ${iso(r.t0)}).`);
  const r2 = all.filter((one) => one !== "r-2");
  noFinding(r.assess({ following: r2, alive: () => true }), "run.ownerless");

  // A run that is not running is nobody's to lose, however its row reads.
  const rest = [...all];
  r.run("r-6", { status: "queued", owner: null });
  r.run("r-7", { status: "waiting", owner: dead });
  noFinding(r.assess({ following: rest }), "run.ownerless");
});

test("8. a run waiting: run.waiting, an information, with the stage", (t) => {
  const r = rig(t);
  r.run("r-1", { status: "waiting", startedAt: r.t0 });
  r.stage("r-1", "draft", { position: 0, status: "done", startedAt: r.t0 });
  r.stage("r-1", "release", { position: 1, status: "waiting", kind: "operator", startedAt: r.t0 + 5 * MINUTE });
  const health = r.assess();
  assert.deepEqual([health.status, codes(health)], ["ok", ["run.waiting"]]);
  assert.deepEqual(findingOf(health, "run.waiting"), {
    code: "run.waiting",
    severity: "info",
    message: `Run r-1 waits for you at stage release since ${iso(r.t0 + 5 * MINUTE)}.`,
    fix: "foreman run continue r-1, or foreman run reject r-1",
  });
  assert.deepEqual(health.runs, { queued: 0, running: 0, waiting: 1 });

  // Of two waiting runs, the oldest; continued, it waits no more.
  r.run("r-2", { status: "waiting", createdAt: r.t0 + MINUTE });
  assert.ok(findingOf(r.assess(), "run.waiting").message.startsWith("Run r-1 "));
  r.run("r-1", { status: "queued", startedAt: r.t0 });
  assert.ok(findingOf(r.assess(), "run.waiting").message.startsWith("Run r-2 "));
});

test("9. a task failed: job.failed; the newest run failed: run.failed", (t) => {
  const r = rig(t);
  const { job } = failedTask(r);
  const health = r.assess();
  assert.deepEqual([health.status, codes(health)], ["warning", ["job.failed"]]);
  assert.deepEqual(findingOf(health, "job.failed"), {
    code: "job.failed",
    severity: "warning",
    message: `${job.id} (${job.title}) failed after 3 attempts: after 3 attempts: could not write the report.`,
    fix: `Read it in the drawer, then: foreman job retry ${job.id}`,
  });

  // Of several, the oldest; and one the operator retried is no longer failed.
  const second = failedTask(r).job;
  assert.ok(findingOf(r.assess(), "job.failed").message.startsWith(`${job.id} (`));
  r.queue.retry(job.id);
  assert.ok(findingOf(r.assess(), "job.failed").message.startsWith(`${second.id} (`));
  r.queue.retry(second.id);
  noFinding(r.assess(), "job.failed");

  // A tick that failed for good is its run's: the run says it, at the stage that failed.
  const tick = r.tick();
  failForGood(r, tick, "the draft is not there");
  r.run("r-1", { status: "failed", error: `job ${tick.id} failed: after 3 attempts: the draft is not there` });
  r.stage("r-1", "draft", { position: 0, status: "failed" });
  const run = r.assess();
  assert.deepEqual(codes(run), ["run.failed"], "and no job.failed for a tick");
  assert.deepEqual(findingOf(run, "run.failed"), {
    code: "run.failed",
    severity: "warning",
    message: `Run r-1 failed at stage draft: job ${tick.id} failed: after 3 attempts: the draft is not there.`,
    fix: "foreman run retry r-1",
  });

  // Only the newest run is looked at: a failure that a later run outlived is history.
  r.run("r-2", { status: "done", createdAt: r.world.clock.now() + 1 });
  noFinding(r.assess(), "run.failed");

  // The newest again, refused at its claim: every stage is skipped, and it is named at the first of its pipeline (§6.3.11).
  r.run("r-3", { status: "failed", createdAt: r.world.clock.now() + 2, error: "no step \"desk:bake\": the registered steps are none" });
  r.stage("r-3", "draft", { position: 0, status: "skipped" });
  r.stage("r-3", "release", { position: 1, status: "skipped" });
  assert.equal(findingOf(r.assess(), "run.failed").message, 'Run r-3 failed at stage draft: no step "desk:bake": the registered steps are none.');
  // Where a stage failed, that stage is named, and not the first.
  r.run("r-4", { status: "failed", createdAt: r.world.clock.now() + 3, error: "stage review timed out: it exceeded its limit of 5 min of its own work" });
  r.stage("r-4", "draft", { position: 0, status: "done" });
  r.stage("r-4", "review", { position: 1, status: "failed" });
  assert.equal(findingOf(r.assess(), "run.failed").message, "Run r-4 failed at stage review: stage review timed out: it exceeded its limit of 5 min of its own work.");
});

test("10. a timer with a lastError: timer.error", (t) => {
  const r = rig(t);
  // The error is the timers' own: a due action that threw.
  const timers = createTimers(r.world.ctx);
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: { kind: "interval", everyMinutes: 15 },
    fire: () => {
      throw new Error("the folder of the sources is not there");
    },
  });
  timers.set("sweep", { enabled: true });
  r.world.clock.advance(15 * MINUTE);
  assert.deepEqual(r.assess().timers, { due: 1, errored: 0 }, "due now, and nothing has looked yet");
  noFinding(r.assess(), "timer.error");
  timers.check();
  const failedAt = r.world.clock.now();
  const health = r.assess();
  assert.deepEqual(codes(health), ["timer.error"]);
  assert.deepEqual(findingOf(health, "timer.error"), {
    code: "timer.error",
    severity: "warning",
    message: `Timer sweep failed at ${iso(failedAt)}: the folder of the sources is not there.`,
    fix: "Fix the cause, then: foreman timer fire sweep",
  });
  assert.deepEqual(health.timers, { due: 0, errored: 1 });

  // Of several, the failure that is the oldest is named.
  r.timer("nightly", { lastError: "the day is not there", lastFiredAt: r.t0 - 60 * MINUTE });
  assert.equal(findingOf(r.assess(), "timer.error").message, `Timer nightly failed at ${iso(r.t0 - 60 * MINUTE)}: the day is not there.`);
  assert.deepEqual(r.assess().timers, { due: 0, errored: 2 });
  // The error of a timer is gone once it fired well.
  r.timer("nightly", { lastFiredAt: r.world.clock.now() });
  assert.ok(findingOf(r.assess(), "timer.error").message.startsWith("Timer sweep failed"));
});
