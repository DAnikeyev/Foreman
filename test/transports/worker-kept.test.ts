// What the worker loop (§6.13) keeps by a worker's name in the ledger, and never in a session: the job
// it holds, a lease that ran out, the visits, and what two processes and a restart see of one another.
// Tests 22 to 25 and 28 of section 7.7, and the restart. What one step answers is in worker.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { createWorkerSteps } from "../../src/transports/index.ts";
import type { WorkerSteps } from "../../src/transports/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, rig } from "./helpers/rig.ts";
import { jobOf, NEEDS_AS, says } from "./helpers/steps.ts";

test("22. a worker that holds a job gets the same job again, with no new lease and no new attempt", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  r.task();
  const job = jobOf(steps.step({ as: "ann" }));
  const other = r.task();
  const leased = r.queue.get(job.id);
  assert.deepEqual([leased?.status, leased?.leasedBy, leased?.attempts, "result" in job], ["leased", "ann", 1, false], "a handout has no result");
  assert.equal(job.prompt, r.queue.get(job.id)?.prompt, "and the whole prompt");

  // A session that was restarted asks again before it does anything: the job it holds, not the next one.
  r.clock.advance(5 * MINUTE);
  r.write(job);
  const again = jobOf(steps.step({ as: "ann" }));
  assert.equal(again.id, job.id);
  const after = r.queue.get(job.id);
  assert.deepEqual([after?.attempts, after?.leaseUntil, after?.leasedBy], [leased?.attempts, leased?.leaseUntil, "ann"], "no new lease and no new attempt");
  assert.equal(r.queue.get(other.id)?.status, "queued", "and the next job stays in the queue");
  assert.equal(r.kinds().filter((kind) => kind === "job.leased").length, 1);
  assert.deepEqual(steps.list()[0], { name: "ann", lastVisitAt: iso(r.t0 + 5 * MINUTE), sitting: { startedAt: iso(r.t0), jobsTaken: 1 }, holding: [job.id] });

  // Which it can then finish and report.
  const done = await r.queue.complete(job.id, r.report(job));
  assert.deepEqual([done.status, done.attempts, done.leasedBy], ["done", 1, null]);
});

test("23. a worker that holds a job whose lease ran out is not handed it back", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  r.task();
  const job = jobOf(steps.step({ as: "ann" }));
  const other = r.task();

  // The lease is over and nobody swept: the job is still `leased` in the ledger, but it is not the worker's any more.
  r.clock.advance(31 * MINUTE);
  const step = steps.step({ as: "ann" });
  assert.equal(step.ok && !step.stop ? step.job.id : undefined, other.id, "another job is handed out, and never the one whose lease ran out");
  assert.deepEqual(steps.list()[0]?.holding, [other.id], "a job whose lease ran out is not held");

  // What the step leased ended the old lease on its way (§6.2.4): the job is back in the queue, waiting out its backoff.
  const back = r.queue.get(job.id);
  assert.deepEqual([back?.status, back?.attempts, back?.leasedBy, back?.error], ["queued", 1, null, "after 1 attempt: the lease ran out"]);
  r.write(other);
  await r.queue.complete(other.id, r.report(other));
  r.clock.advance(MINUTE);
  assert.equal(jobOf(steps.step({ as: "ann" })).id, job.id, "and it is taken again, as its second attempt");
  assert.equal(r.queue.get(job.id)?.attempts, 2);
});

test("24. as empty: refused, and nothing is written", (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const job = r.task();
  for (const as of ["", "   "]) {
    refusal(() => steps.step({ as }), 400, NEEDS_AS);
    refusal(() => steps.visit(as), 400, NEEDS_AS);
  }
  assert.deepEqual([steps.list(), r.kinds(), r.queue.get(job.id)?.status], [[], ["job.created"], "queued"], "no row, no lease");
});

test("25. --role keeps to that role", async (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  const editor = (title: string): Job => r.task({ role: "editor", title, writes: [{ path: `company/reports/editor/${title}.md`, shape: "A verdict" }] });
  const first = editor("first");
  const writers = [r.task(), r.task()];
  const second = editor("second");

  const call = async (): Promise<Job> => {
    const job = jobOf(steps.step({ as: "ann", role: "editor" }));
    r.write(job);
    await r.queue.complete(job.id, r.report(job));
    return r.queue.get(job.id) as Job;
  };
  assert.equal((await call()).id, first.id, "the oldest of the role, and no job of another role");
  assert.equal((await call()).id, second.id);
  says(steps.step({ as: "ann", role: "editor" }), "queue-empty");
  assert.deepEqual(writers.map((one) => r.queue.get(one.id)?.status), ["queued", "queued"], "the jobs of other roles were not touched");

  // A role nobody has is no refusal: nothing of it is ready.
  says(steps.step({ as: "ann", role: "nobody" }), "queue-empty");
});

test("28. visit writes workers.lastVisitAt and opens no sitting; as empty is refused", (t) => {
  const r = rig(t);
  const steps = createWorkerSteps(r.world.ctx, r.queue);
  r.task();
  assert.deepEqual(steps.list(), []);
  steps.visit("ann");
  steps.visit("ben");
  assert.deepEqual(steps.list(), [
    { name: "ann", lastVisitAt: iso(r.t0), sitting: null, holding: [] },
    { name: "ben", lastVisitAt: iso(r.t0), sitting: null, holding: [] },
  ]);
  r.clock.advance(MINUTE);
  steps.visit("ann");
  assert.deepEqual(steps.list()[0]?.lastVisitAt, iso(r.t0 + MINUTE), "a later visit moves the moment");
  assert.equal(r.kinds().length, 1, "a visit changes no job and writes no event");
  refusal(() => steps.visit(""), 400, NEEDS_AS);
});

test("several workers at once: two names in two processes share one queue, and no job reaches two of them", async (t) => {
  const r = rig(t);
  const other = r.world.reopen();
  const here = createWorkerSteps(r.world.ctx, r.queue);
  const there = createWorkerSteps(other, createQueue(other));
  const handOut = async (steps: WorkerSteps, as: string, label: string): Promise<string> => {
    const job = jobOf(steps.step({ as }));
    // Only the worker that holds a job can report it: the lease is to the name.
    r.write(job);
    await r.queue.complete(job.id, r.report(job));
    return `${label}:${job.id}`;
  };

  const taken: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    r.tick();
    r.task();
    // Each worker asks from its own process, and gets a job the other does not have.
    taken.push(await handOut(here, "ann", "ann"), await handOut(there, "ben", "ben"));
  }
  assert.equal(new Set(taken.map((one) => one.split(":")[1])).size, 6, "six jobs, six leases");
  assert.deepEqual(
    taken.filter((one) => one.startsWith("ann")).map((one) => one.slice(4)),
    ["j-1", "j-3", "j-5"],
    "each got the oldest of its turn: the queue serves them both, in order",
  );
  // What one process wrote of the workers, the other reads.
  assert.deepEqual(there.list().map((one) => [one.name, one.sitting?.jobsTaken]), [
    ["ann", 3],
    ["ben", 3],
  ]);
  // A stop set in one process is said in the other.
  assert.deepEqual(here.stop("ben"), ["ben"]);
  says(there.step({ as: "ben" }), "stopped-by-operator");
});

test("a restart finds the sitting, the job the worker holds and a stop asked for while it was away", async (t) => {
  const r = rig(t);
  const before = createWorkerSteps(r.world.ctx, r.queue);
  r.task();
  const job = jobOf(before.step({ as: "ann", maxJobs: 3 }));
  const lease = r.queue.get(job.id)?.leaseUntil;
  assert.deepEqual(before.stop("ann"), ["ann"]);
  r.clock.advance(2 * MINUTE);

  // Another process opens the company: what the loop keeps is in the ledger, not in a session.
  const again = r.world.reopen();
  const after = createWorkerSteps(again, createQueue(again));
  const found = after.list();
  assert.deepEqual(found, [{ name: "ann", lastVisitAt: iso(r.t0), sitting: { startedAt: iso(r.t0), jobsTaken: 1 }, holding: [job.id] }]);
  // The stop comes first, and is spent; the sitting is closed with it.
  says(after.step({ as: "ann" }), "stopped-by-operator");
  assert.deepEqual(after.list()[0]?.sitting, null);
  // Then the job the name still holds is handed out again, under its first lease and its first attempt.
  const held = jobOf(after.step({ as: "ann" }));
  assert.deepEqual([held.id, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.leaseUntil], [job.id, 1, lease]);
  assert.equal(after.step({ as: "ann" }).stop, false, "and once more, for a session that asks twice");
  r.write(job);
  await r.queue.complete(job.id, r.report(job));
});
