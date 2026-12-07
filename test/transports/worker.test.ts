// The worker loop (§6.13), call by call: what one step answers, and when it says to stop. Tests 17 to
// 21 of section 7.7, and where the budgets of a sitting come from. What the loop keeps by a name, from
// one call to the next and from one process to the next, is in worker-kept.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, iso } from "../../src/core/index.ts";
import type { JobHandout } from "../../src/jobs/index.ts";
import { createWorkerSteps, WORKER_SETTINGS } from "../../src/transports/index.ts";
import type { WorkerStep } from "../../src/transports/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, rig } from "./helpers/rig.ts";
import { jobOf, says } from "./helpers/steps.ts";

test("17. stop by the operator: worker stop --as ann, then step({ as: \"ann\" }) says stopped-by-operator once, and the next call works again", (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const job = r.task();
  assert.deepEqual(steps.stop("ann"), ["ann"]);

  says(steps.step({ as: "ann" }), "stopped-by-operator");
  assert.equal(r.queue.get(job.id)?.status, "queued", "no job was leased behind the stop");
  assert.equal(r.queue.get(job.id)?.attempts, 0);
  assert.deepEqual(steps.list(), [{ name: "ann", lastVisitAt: iso(r.t0), sitting: null, holding: [] }], "the call was a visit, and the flag is spent");

  assert.equal(jobOf(steps.step({ as: "ann" })).id, job.id, "the next call works again");
  assert.equal(r.queue.get(job.id)?.leasedBy, "ann");
  assert.deepEqual(r.kinds(), ["job.created", "job.leased"], "a stop of the loop is no event of its own");
});

test("18. worker stop with no name stops every worker the ledger knows, and names them", (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const [first, second] = [r.task(), r.task()];
  jobOf(steps.step({ as: "ann" }));
  steps.visit("ben");
  r.clock.advance(MINUTE);

  assert.deepEqual(steps.stop(), ["ann", "ben"]);
  says(steps.step({ as: "ben" }), "stopped-by-operator");
  // ann holds a job from before the stop: the stop does not take it (the operator cancels a job to stop it), and is said first.
  says(steps.step({ as: "ann" }), "stopped-by-operator");
  assert.equal(r.queue.get(first.id)?.status, "leased", "a job a worker holds is left to it");
  assert.equal(jobOf(steps.step({ as: "ann" })).id, first.id, "which it is handed again, before any sitting opens");
  assert.equal(jobOf(steps.step({ as: "ben" })).id, second.id);
  // A name nobody gave a row: not known, and not named.
  assert.deepEqual(steps.stop(), ["ann", "ben"]);
  // A named worker that never came is told at its first call: the flag is set for the name.
  assert.deepEqual(steps.stop("cy"), ["cy"]);
  assert.deepEqual(steps.list().map((one) => [one.name, one.lastVisitAt, one.sitting]), [
    ["ann", iso(r.t0 + MINUTE), null],
    ["ben", iso(r.t0 + MINUTE), { startedAt: iso(r.t0 + MINUTE), jobsTaken: 1 }],
    ["cy", null, null],
  ]);
  says(steps.step({ as: "cy" }), "stopped-by-operator");
  // An empty name stops nobody: it is not read as every worker.
  refusal(() => steps.stop(""), 400, "worker stop needs a worker's name after --as, or no --as at all to stop every worker");
  refusal(() => steps.stop("   "), 400, "worker stop needs a worker's name after --as, or no --as at all to stop every worker");
});

test("19. the sitting limit by jobs: with maxJobs 2, the third call says sitting-limit; the call after it takes a new job", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const jobs = [r.task(), r.task(), r.task()];
  const call = (): WorkerStep => steps.step({ as: "ann", maxJobs: 2 });
  const finish = async (job: JobHandout): Promise<void> => {
    r.write(job);
    await r.queue.complete(job.id, r.report(job));
  };

  await finish(jobOf(call()));
  assert.deepEqual(steps.list()[0]?.sitting, { startedAt: iso(r.t0), jobsTaken: 1 });
  await finish(jobOf(call()));
  assert.deepEqual(steps.list()[0]?.sitting, { startedAt: iso(r.t0), jobsTaken: 2 });

  says(call(), "sitting-limit");
  assert.equal(r.queue.get(jobs[2]?.id ?? "")?.status, "queued", "no job was leased behind the limit");
  assert.equal(steps.list()[0]?.sitting, null, "the sitting is closed with the stop");

  // The call after it opens a fresh sitting, which counts from zero.
  const third = jobOf(call());
  assert.deepEqual([third.id, steps.list()[0]?.sitting], [jobs[2]?.id, { startedAt: iso(r.t0), jobsTaken: 1 }]);
});

test("20. the sitting limit by minutes: with maxMinutes 30, a call 30 min later says sitting-limit", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  for (let index = 0; index < 6; index += 1) r.task();
  const call = (): WorkerStep => steps.step({ as: "ann", maxMinutes: 30 });
  const finish = async (job: JobHandout): Promise<void> => {
    r.write(job);
    await r.queue.complete(job.id, r.report(job));
  };

  await finish(jobOf(call()));
  // A minute short of the limit the sitting goes on, whatever it took: the limit of jobs is not this one.
  r.clock.advance(29 * MINUTE);
  await finish(jobOf(call()));
  r.clock.advance(MINUTE);
  says(call(), "sitting-limit");
  assert.equal(steps.list()[0]?.sitting, null);

  // The next call opens a fresh sitting, and its minutes count from there.
  await finish(jobOf(call()));
  assert.deepEqual(steps.list()[0]?.sitting, { startedAt: iso(r.t0 + 30 * MINUTE), jobsTaken: 1 });
  r.clock.advance(29 * MINUTE);
  await finish(jobOf(call()));
  r.clock.advance(MINUTE);
  says(call(), "sitting-limit");
  assert.equal(steps.list()[0]?.sitting, null);
});

test("21. queue-empty when nothing is ready for the worker; a to-do is never handed out", (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const todo = r.queue.openTodo({ title: "A to-do for the operator", origin: "operator" });
  says(steps.step({ as: "ann" }), "queue-empty");

  // A job that is not ready yet is not handed out either: one in a backoff.
  const job = r.task();
  r.queue.lease(job.id, "ben");
  r.queue.fail(job.id, "not now");
  assert.equal(r.queue.get(job.id)?.status, "queued");
  says(steps.step({ as: "ann" }), "queue-empty");

  // The to-do is still the operator's, and nothing of it was leased.
  assert.deepEqual([r.queue.get(todo.id)?.status, r.queue.get(todo.id)?.attempts, r.kinds().filter((kind) => kind === "job.leased").length], ["open", 0, 1]);
  assert.equal(steps.list()[0]?.sitting, null, "a sitting that found nothing is closed");
  // The backoff over, the job is handed out.
  r.clock.advance(MINUTE);
  assert.equal(jobOf(steps.step({ as: "ann" })).id, job.id);
});

test("the budgets of a sitting come from the settings when the worker gives none, and a flag is held to the range of its setting", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  for (let index = 0; index < 4; index += 1) r.task();
  changeSettings(r.world.ctx, [WORKER_SETTINGS], "worker", { maxJobs: 1, maxMinutes: 7 });
  const finish = async (job: JobHandout): Promise<void> => {
    r.write(job);
    await r.queue.complete(job.id, r.report(job));
  };

  await finish(jobOf(steps.step({ as: "ann" })));
  says(steps.step({ as: "ann" }), "sitting-limit");
  await finish(jobOf(steps.step({ as: "ann", maxJobs: 3 })));
  // One flag given: the other comes from the setting.
  r.clock.advance(7 * MINUTE);
  says(steps.step({ as: "ann", maxJobs: 3 }), "sitting-limit");

  // A flag out of range is refused with the range, and nothing is written: not the visit, and not a lease.
  r.clock.advance(MINUTE);
  for (const [flags, message] of [
    [{ maxJobs: 0 }, "--max-jobs must be a whole number from 1 to 100 (got 0)"],
    [{ maxJobs: 101 }, "--max-jobs must be a whole number from 1 to 100 (got 101)"],
    [{ maxJobs: 2.5 }, "--max-jobs must be a whole number from 1 to 100 (got 2.5)"],
    [{ maxJobs: Number.NaN }, "--max-jobs must be a whole number from 1 to 100 (got NaN)"],
    [{ maxMinutes: 1441 }, "--max-minutes must be a whole number from 1 to 1440 (got 1441)"],
    [{ maxMinutes: -5 }, "--max-minutes must be a whole number from 1 to 1440 (got -5)"],
  ] as const) {
    const before = steps.list()[0]?.lastVisitAt;
    refusal(() => steps.step({ as: "ann", ...flags }), 400, message);
    assert.equal(steps.list()[0]?.lastVisitAt, before, `${JSON.stringify(flags)}: the visit was not noted`);
  }
});
