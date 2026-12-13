// An attempt that ended badly (§6.2.6, §6.2.7): the backoff, the attempts spent, the last that fails the
// job, and a lease that ran out because nobody came back. And what a process that opens the ledger
// again finds: the queue keeps everything in the ledger and nothing to itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, iso } from "../../src/core/index.ts";
import { createQueue, DEFAULT_QUEUE_LIMITS, QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";

const TAKE = 'take it first with "foreman tick next --as <your worker name>"';

test("12. expire: a lease that ran out puts the job back with a backoff of 1 min, error = after 1 attempt: the lease ran out, and the attempt lease-expired with its wallMs. A second expire returns 0", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(30 * MINUTE - 1);
  assert.equal(r.queue.expire(), 0, "a lease with a moment left is left alone");
  assert.equal(r.queue.get(job.id)?.status, "leased");
  // The lease is over at its last moment: it is not after now.
  r.world.clock.advance(1);
  assert.equal(r.queue.expire(), 1);
  const now = r.world.clock.now();
  const back = r.queue.get(job.id);
  assert.deepEqual(
    [back?.status, back?.attempts, back?.availableAt, back?.leaseUntil, back?.leasedBy, back?.error, back?.doneAt],
    ["queued", 1, iso(now + MINUTE), null, null, "after 1 attempt: the lease ran out", null],
  );
  // The attempt ended when its lease ran out, and took no more than the lease.
  assert.deepEqual(r.attempts(), [
    { jobId: job.id, attempt: 1, worker: "ann", startedAt: iso(r.t0), endedAt: iso(r.t0 + 30 * MINUTE), wallMs: 30 * MINUTE, outcome: "lease-expired", reported: null, error: "the lease ran out", refusals: null },
  ]);
  assert.equal(r.messages().at(-1), `${job.id} back in the queue, next attempt in 1 min (after 1 attempt: the lease ran out)`);
  assert.equal(r.queue.expire(), 0, "a job that is not leased is left alone by a second look");
  assert.equal(r.queue.get(job.id)?.attempts, 1);

  // Found a minute late, the attempt still ended with its lease: it never counts for more than the lease.
  const s = rig(t);
  const late = s.task();
  s.queue.leaseNext({ worker: "ann" });
  s.world.clock.advance(3 * 60 * MINUTE);
  assert.equal(s.queue.expire(), 1);
  assert.equal(s.attempts()[0]?.wallMs, 30 * MINUTE);
  assert.equal(s.queue.get(late.id)?.availableAt, iso(s.world.clock.now() + MINUTE), "the backoff counts from when it was found");
});

test("13. three failed attempts: the third makes the job failed, with doneAt and after 3 attempts: …; leaseNext never gives it again; the event is job.failed", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(MINUTE);
  const afterFirst = r.queue.fail(job.id, "could not write the report");
  assert.deepEqual([afterFirst.status, afterFirst.attempts, afterFirst.availableAt, afterFirst.error], ["queued", 1, iso(r.t0 + 2 * MINUTE), "after 1 attempt: could not write the report"]);

  r.world.clock.advance(MINUTE);
  const second = r.queue.leaseNext({ worker: "ben" });
  assert.equal(second?.attempts, 2);
  const afterSecond = r.queue.fail(job.id, "still could not");
  assert.deepEqual([afterSecond.status, afterSecond.attempts, afterSecond.availableAt, afterSecond.error], ["queued", 2, iso(r.t0 + 7 * MINUTE), "after 2 attempts: still could not"]);

  r.world.clock.advance(5 * MINUTE);
  const third = r.queue.leaseNext({ worker: "cy" });
  assert.equal(third?.attempts, 3);
  r.world.clock.advance(MINUTE);
  const failed = r.queue.fail(job.id, "nothing works");
  assert.deepEqual(
    [failed.status, failed.attempts, failed.error, failed.doneAt, failed.leaseUntil, failed.leasedBy, failed.result],
    ["failed", 3, "after 3 attempts: nothing works", iso(r.t0 + 8 * MINUTE), null, null, null],
  );
  assert.equal(r.queue.leaseNext({ worker: "dan" }), null);
  r.world.clock.advance(24 * 60 * MINUTE);
  assert.equal(r.queue.leaseNext({ worker: "dan" }), null, "never leased again by itself");
  assert.equal(r.queue.expire(), 0);

  // The log tells the whole life, oldest first.
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued", "job.leased", "job.requeued", "job.leased", "job.failed"]);
  assert.deepEqual(r.messages().slice(1), [
    `${job.id} leased by ann (attempt 1)`,
    `${job.id} back in the queue, next attempt in 1 min (after 1 attempt: could not write the report)`,
    `${job.id} leased by ben (attempt 2)`,
    `${job.id} back in the queue, next attempt in 5 min (after 2 attempts: still could not)`,
    `${job.id} leased by cy (attempt 3)`,
    `${job.id} failed after 3 attempts: nothing works`,
  ]);
  assert.deepEqual(
    r.attempts().map((one) => [one.attempt, one.worker, one.outcome, one.error, one.wallMs]),
    [[1, "ann", "failed", "could not write the report", MINUTE], [2, "ben", "failed", "still could not", 0], [3, "cy", "failed", "nothing works", MINUTE]],
  );
});

test("14. with attempts = 5 the backoffs are 1, 5, 15 and 60 min", (t) => {
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 5 }) } });
  const job = r.task();
  assert.equal(job.maxAttempts, 5);
  const waits: number[] = [];
  for (const reason of ["one", "two", "three", "four"]) {
    r.queue.lease(job.id, "ann");
    const before = r.world.clock.now();
    const after = r.queue.fail(job.id, reason);
    assert.equal(after.status, "queued", `after "${reason}" the job has attempts left`);
    const wait = Date.parse(after.availableAt as string) - before;
    waits.push(wait);
    r.world.clock.advance(wait + MINUTE);
  }
  assert.deepEqual(waits, [1, 5, 15, 60].map((minutes) => minutes * MINUTE));
  r.queue.lease(job.id, "ann");
  const failed = r.queue.fail(job.id, "five");
  assert.deepEqual([failed.status, failed.attempts, failed.error], ["failed", 5, "after 5 attempts: five"]);
});

test("the backoff is read at each release, from the settings in force", (t) => {
  const r = rig(t);
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { attempts: 5 });
  const job = r.task();
  const round = (): number => {
    r.queue.lease(job.id, "ann");
    const before = r.world.clock.now();
    const wait = Date.parse(r.queue.fail(job.id, "no").availableAt as string) - before;
    r.world.clock.advance(wait + MINUTE);
    return wait;
  };
  assert.equal(round(), MINUTE);
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { backoffMinutes: [7, 2] });
  assert.equal(round(), 2 * MINUTE, "the second number of the list in force, for the second failed attempt");
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { backoffMinutes: [3] });
  assert.equal(round(), 3 * MINUTE);
  assert.equal(r.queue.get(job.id)?.attempts, 3, "and the job still has attempts left");
  assert.deepEqual(r.queue.limits(), { attempts: 5, leaseMinutes: 30, backoffMinutes: [3], batchMax: 4 });
});

test("15. fail on a job that is not leased, and on an id nobody knows: the refusals of §6.2.13", async (t) => {
  const r = rig(t);
  const job = r.task();
  refusal(() => r.queue.fail(job.id, "not yet"), 409, `${job.id} is queued, not leased: ${TAKE}`);
  refusal(() => r.queue.fail("j-99", "nobody"), 404, "no job j-99");
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  await r.queue.complete(job.id, r.report(job));
  refusal(() => r.queue.fail(job.id, "too late"), 409, `${job.id} is done, not leased: ${TAKE}`);
  refusal(() => r.queue.fail(job.id, ""), 400, "the reason must be a non-empty text");
  refusal(() => r.queue.fail(job.id, "  \n"), 400, "the reason must be a non-empty text");
  assert.equal(r.attempts().length, 1, "the refused calls spent no attempt");

  // A reason is cut to 500 characters, and kept on one line in the messages as it was given.
  r.world.clock.advance(MINUTE);
  const other = r.task();
  r.queue.leaseNext({ worker: "ann" });
  const cut = r.queue.fail(other.id, `  ${"r".repeat(600)}  `);
  assert.equal(cut.error, `after 1 attempt: ${"r".repeat(500)}`);
});

test("22. a report that arrives after its lease ran out is refused", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  r.world.clock.advance(31 * MINUTE);
  const now = r.world.clock.now();
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is queued, not leased: ${TAKE}`);
  // The report expired the lease first: the attempt is spent, and the job waits for its backoff.
  const after = r.queue.get(job.id);
  assert.deepEqual([after?.status, after?.attempts, after?.availableAt, after?.result, after?.error], ["queued", 1, iso(now + MINUTE), null, "after 1 attempt: the lease ran out"]);
  assert.equal(r.attempts()[0]?.outcome, "lease-expired");
  // A failure reported as late is refused the same way, and spends no second attempt.
  refusal(() => r.queue.fail(job.id, "too late"), 409, `${job.id} is queued, not leased: ${TAKE}`);
  assert.equal(r.queue.get(job.id)?.attempts, 1);
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued"], "nothing of the report was written");
});

test("a job whose last attempt lost its lease fails the job, as a report of failure would", (t) => {
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 2 }) } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(31 * MINUTE);
  r.queue.expire();
  r.world.clock.advance(MINUTE);
  r.queue.leaseNext({ worker: "ben" });
  r.world.clock.advance(45 * MINUTE);
  assert.equal(r.queue.expire(), 1);
  const failed = r.queue.get(job.id);
  assert.deepEqual([failed?.status, failed?.attempts, failed?.error, failed?.doneAt], ["failed", 2, "after 2 attempts: the lease ran out", iso(r.world.clock.now())]);
  assert.deepEqual(r.attempts().map((one) => [one.attempt, one.outcome, one.wallMs]), [[1, "lease-expired", 30 * MINUTE], [2, "lease-expired", 30 * MINUTE]]);
  assert.equal(r.messages().at(-1), `${job.id} failed after 2 attempts: the lease ran out`);
});

test("a job a worker held when a process ended stays with that worker until its lease runs out; then the next process ends the attempt and the job is taken again", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  // The process that leased is gone with its queue: another opens the same ledger.
  const after = createQueue(r.world.reopen());
  assert.equal(after.leaseNext({ worker: "ben" }), null, "the lease is ann's until it runs out: a worker that was restarted can finish and report it");
  assert.deepEqual([after.get(job.id)?.status, after.get(job.id)?.leasedBy, after.get(job.id)?.attempts, after.get(job.id)?.prompt], ["leased", "ann", 1, job.prompt]);
  r.world.clock.advance(30 * MINUTE);
  assert.equal(after.leaseNext({ worker: "ben" }), null, "at the last moment of the lease too");
  r.world.clock.advance(1);
  assert.equal(after.leaseNext({ worker: "ben" }), null, "one moment past it, the look ends the lease, and the job waits for its backoff");
  assert.deepEqual([after.get(job.id)?.status, after.get(job.id)?.attempts, after.get(job.id)?.error], ["queued", 1, "after 1 attempt: the lease ran out"]);
  r.world.clock.advance(MINUTE);
  const again = after.leaseNext({ worker: "ben" });
  assert.deepEqual([again?.id, again?.attempts, again?.leasedBy, again?.status], [job.id, 2, "ben", "leased"]);
  assert.deepEqual(
    r.attempts().map((one) => [one.attempt, one.worker, one.outcome, one.error]),
    [[1, "ann", "lease-expired", "the lease ran out"], [2, "ben", "running", null]],
  );
  // A report names no worker (§6.18): while the job is leased, a report on the command line is a report.
  assert.equal(r.queue.fail(job.id, "back at last").attempts, 2);
});

test("the worker that was restarted reports in time, to the queue of a process that opened the ledger again: the report is accepted", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  const after = createQueue(r.world.reopen());
  r.world.clock.advance(29 * MINUTE);
  r.write(job);
  const done = await after.complete(job.id, r.report(job));
  assert.equal(done.status, "done");
  assert.equal(r.attempts()[0]?.wallMs, 29 * MINUTE);
});

test("after a retry the job is leased again, and the attempts of the first round are kept: the rows are numbered on, for the table keeps one row a number", (t) => {
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 1 }) } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.fail(job.id, "the first round");
  assert.equal(r.queue.get(job.id)?.status, "failed");
  r.queue.retry(job.id);
  const again = r.queue.leaseNext({ worker: "ben" });
  assert.deepEqual([again?.status, again?.attempts, again?.maxAttempts], ["leased", 1, 1]);
  assert.deepEqual(
    r.attempts().map((one) => [one.attempt, one.worker, one.outcome, one.error]),
    [[1, "ann", "failed", "the first round"], [2, "ben", "running", null]],
  );
  assert.equal(r.messages().at(-1), `${job.id} leased by ben (attempt 1)`, "the count of the job starts again, as §6.2.10 says");
});
