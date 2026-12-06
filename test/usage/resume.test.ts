// What the usage makes of a restart. The area keeps nothing of its own: every row is the queue's,
// in the ledger, so what survives a restart is the queue's work and not a copy of it. A second
// context on the same ledger and the same clock is what another process is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createQueue } from "../../src/jobs/index.ts";
import { execute, iso, queryOne, recentEvents } from "../../src/core/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { MINUTE, rig } from "./helpers/rig.ts";

test("what one process wrote, another reads the same: the rows and the sums are the ledger's and no process's", async (t) => {
  const r = rig(t);
  const done = r.task({ role: "writer" });
  r.take(done, "ann");
  r.at(r.t0 + MINUTE);
  await r.done(done);
  const broken = r.task({ role: "editor" });
  r.take(broken, "bob");
  r.at(r.t0 + 2 * MINUTE);
  r.fails(broken, "no source");

  const other = r.world.reopen();
  assert.deepEqual(usageRows(other), usageRows(r.world.ctx));
  assert.deepEqual(usageSummary(other, { days: 7 }), usageSummary(r.world.ctx, { days: 7 }));
  assert.equal(usageSummary(other, { days: 7 }).attempts, 2);

  // An attempt the other process makes is read by the first at its next look, and by nobody before.
  const queue = createQueue(other);
  const late = queue.enqueue({
    id: "j-late",
    kind: "task",
    role: "writer",
    title: "A late job",
    prompt: "# Task j-late\n\nWrite the report.\n",
    task: ["Write the report."],
    writes: [{ path: "company/reports/writer/late.md", shape: "A report" }],
    origin: "operator",
  });
  r.at(r.t0 + 3 * MINUTE);
  assert.equal(usageRows(r.world.ctx).length, 2);
  queue.lease(late.id, "ann");
  assert.deepEqual(
    usageRows(r.world.ctx).map((row) => [row.jobId, row.outcome]),
    [["j-late", "running"], [broken.id, "failed"], [done.id, "done"]],
  );
});

test("an attempt that ran when a process died stays running until a queue ends its lease; then it reads as that lease ended it", (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job, "ann");
  // The process that leased it is gone. Another opens the ledger a minute before the lease runs out.
  const other = r.world.reopen();
  const queue = createQueue(other);
  r.at(r.t0 + 29 * MINUTE);
  assert.equal(queue.expire(), 0);
  assert.deepEqual(
    usageRows(other).map((row) => [row.outcome, row.endedAt, row.wallMs, row.error]),
    [["running", null, null, null]],
  );
  // Noticed an hour and a half late. The attempt ended when its lease ran out, and not when somebody came.
  r.at(r.t0 + 100 * MINUTE);
  assert.equal(queue.expire(), 1);
  const ended = [["lease-expired", iso(r.t0 + 30 * MINUTE), 30 * MINUTE, "the lease ran out"]];
  assert.deepEqual(
    usageRows(other).map((row) => [row.outcome, row.endedAt, row.wallMs, row.error]),
    ended,
  );
  // The first process reads the same, and a second look ends nothing twice.
  assert.deepEqual(usageRows(r.world.ctx), usageRows(other));
  assert.equal(queue.expire(), 0);
  assert.equal(usageSummary(r.world.ctx, { days: 1 }).wallMs, 30 * MINUTE);
});

test("a job that was retried counts its attempts again from 0, and its rows go on from the last number", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job, "ann");
  r.at(r.t0 + MINUTE);
  r.fails(job, "first");
  r.at(r.t0 + 2 * MINUTE);
  r.take(job, "ann");
  r.at(r.t0 + 3 * MINUTE);
  r.fails(job, "second");
  r.at(r.t0 + 8 * MINUTE);
  r.take(job, "bob");
  r.at(r.t0 + 9 * MINUTE);
  r.fails(job, "third");
  assert.equal(r.queue.get(job.id)?.status, "failed");

  // A fresh cycle: the job counts again from 0.
  r.queue.retry(job.id);
  assert.equal(r.queue.get(job.id)?.attempts, 0);
  r.at(r.t0 + 10 * MINUTE);
  r.take(job, "bob");
  r.at(r.t0 + 15 * MINUTE);
  await r.done(job);
  assert.equal(r.queue.get(job.id)?.attempts, 1);

  const rows = usageRows(r.world.ctx, { jobId: job.id });
  assert.deepEqual(
    rows.map((row) => [row.attempt, row.outcome]),
    [
      [4, "done"],
      [3, "failed"],
      [2, "failed"],
      [1, "failed"],
    ],
  );
  // Every attempt cost its read: the retried ones are not forgotten.
  const summary = usageSummary(r.world.ctx, { jobId: job.id });
  assert.equal(summary.attempts, 4);
  assert.equal(summary.promptChars, 4 * (job.promptChars ?? 0));
  assert.deepEqual(summary.byOutcome, { running: 0, done: 1, failed: 3, "lease-expired": 0, cancelled: 0 });
});

test("a cancelled attempt reads cancelled, with what the worker said when it said something", async (t) => {
  const r = rig(t);
  const byFail = r.task();
  const byOk = r.task();
  const byLease = r.task();
  // 1. The operator asks, and the worker reports that it stopped.
  r.take(byFail, "bob");
  r.at(r.t0 + MINUTE);
  r.queue.cancel(byFail.id);
  r.at(r.t0 + 2 * MINUTE);
  assert.throws(() => r.fails(byFail, "stopping as asked"), /was cancelled by the operator while it ran/);
  // 2. The operator asks, and the worker reports the work done: nothing is accepted.
  r.take(byOk, "ann");
  r.at(r.t0 + 3 * MINUTE);
  r.queue.cancel(byOk.id);
  r.at(r.t0 + 4 * MINUTE);
  r.write(byOk);
  await assert.rejects(r.queue.complete(byOk.id, byOk.writes[0]), /was cancelled by the operator while it ran/);
  // 3. The operator asks, and nobody comes: the lease runs out.
  r.take(byLease, "bob");
  r.at(r.t0 + 5 * MINUTE);
  r.queue.cancel(byLease.id);
  r.at(r.t0 + 35 * MINUTE);
  assert.equal(r.queue.expire(), 1);

  const how = (job: string) => {
    const row = usageRows(r.world.ctx, { jobId: job })[0];
    return [row.outcome, row.startedAt, row.endedAt, row.wallMs, row.error];
  };
  assert.deepEqual(how(byFail.id), ["cancelled", iso(r.t0), iso(r.t0 + 2 * MINUTE), 2 * MINUTE, "stopping as asked"]);
  assert.deepEqual(how(byOk.id), ["cancelled", iso(r.t0 + 2 * MINUTE), iso(r.t0 + 4 * MINUTE), 2 * MINUTE, null]);
  assert.deepEqual(how(byLease.id), ["cancelled", iso(r.t0 + 4 * MINUTE), iso(r.t0 + 34 * MINUTE), 30 * MINUTE, "the lease ran out"]);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 1 }).byOutcome, { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 3 });
});

test("usage writes nothing: no row, no event, however it is asked", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job, "ann");
  await r.done(job);
  r.task();
  const ledger = r.world.ctx.ledger;
  // What this connection changed, and what the log holds.
  const state = () => [Number(queryOne(ledger, "SELECT total_changes() AS n")?.n), recentEvents(ledger, 500).length];
  const before = state();
  usageRows(r.world.ctx);
  usageRows(r.world.ctx, { jobId: job.id, role: "writer", worker: "ann", kind: "task", since: iso(r.t0), limit: 1 });
  usageSummary(r.world.ctx);
  usageSummary(r.world.ctx, { days: 1, jobId: job.id, role: "writer", worker: "ann" });
  usageSummary(r.world.ctx, { since: iso(r.t0) });
  assert.deepEqual(state(), before);
});

test("a read is answered while another process holds the ledger to write, and it leaves that write alone", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job, "ann");
  await r.done(job);
  const other = r.world.reopen();
  other.ledger.db.exec("BEGIN IMMEDIATE");
  try {
    assert.equal(usageRows(r.world.ctx).length, 1);
    assert.equal(usageSummary(r.world.ctx, { days: 1 }).attempts, 1);
    // The other process goes on to write what it held the ledger for.
    execute(other.ledger, "UPDATE jobs SET title = ? WHERE id = ?", ["Renamed while usage was read", job.id]);
    other.ledger.db.exec("COMMIT");
  } finally {
    if (other.ledger.db.isTransaction) other.ledger.db.exec("ROLLBACK");
  }
  assert.equal(r.queue.get(job.id)?.title, "Renamed while usage was read");
});
