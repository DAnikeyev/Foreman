// A batch (§6.2.4): `leaseMany` leases up to a count of jobs in one transaction, each the job a call
// of its own would take then, so the fairness rule holds inside a batch as it holds between calls.
// The count is held to `queue.batchMax` (§6.23), and a batch that cannot be whole is kept in no part.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, execute, iso, query } from "../../src/core/index.ts";
import { createQueue, QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, rig } from "./helpers/queue.ts";

const kindOf = (job: Job): string => job.kind;
const idsOf = (jobs: readonly (Job | null)[]): (string | undefined)[] => jobs.map((job) => job?.id);

test("a batch of three out of five ready tasks takes the three oldest, each as a lease of its own would have it", (t) => {
  const r = rig(t);
  const jobs = [r.task()];
  for (let index = 0; index < 4; index += 1) {
    r.world.clock.advance(MINUTE);
    jobs.push(r.task());
  }
  const at = r.world.clock.now();
  const taken = r.queue.leaseMany({ worker: "ann" }, 3);
  assert.deepEqual(idsOf(taken), idsOf(jobs.slice(0, 3)), "the oldest first, and as many as were asked for");
  for (const job of taken) {
    // One moment for the whole batch: every lease of it ends together.
    assert.deepEqual([job.status, job.leasedBy, job.leaseUntil, job.attempts, job.error], ["leased", "ann", iso(at + 30 * MINUTE), 1, null]);
    // Whole, with its prompt: what a call of one job hands out.
    assert.deepEqual(r.queue.get(job.id), job);
  }
  assert.deepEqual(r.attempts().map((row) => [row.jobId, row.attempt, row.worker, row.startedAt, row.outcome]), idsOf(jobs.slice(0, 3)).map((id) => [id, 1, "ann", iso(at), "running"]));
  assert.deepEqual(r.kinds().slice(-3), ["job.leased", "job.leased", "job.leased"], "one event a lease");
  // The board lists what is ready before what is leased (§6.19): the two that were not taken, then the three ann holds.
  assert.deepEqual(
    r.queue.list().map((job) => [job.id, job.status, job.leasedBy]),
    [
      [jobs[3]?.id, "queued", null],
      [jobs[4]?.id, "queued", null],
      ...jobs.slice(0, 3).map((job) => [job.id, "leased", "ann"]),
    ],
  );
});

test("a count above what is ready takes what is there, and a queue with nothing to take gives an empty list and writes nothing", (t) => {
  const r = rig(t);
  assert.deepEqual(r.queue.leaseMany({ worker: "ann" }, 4), []);
  assert.deepEqual(r.kinds(), [], "a look that finds nothing writes nothing");
  // A to-do waits for a person: it is not work a batch takes.
  r.todo();
  assert.deepEqual(r.queue.leaseMany({ worker: "ann" }, 4), []);
  // A job in a backoff is not ready for a batch either.
  const waiting = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.fail(waiting.id, "could not write the report");
  assert.deepEqual(r.queue.leaseMany({ worker: "ben" }, 4), []);
  const ready = r.task();
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "ben" }, 4)), [ready.id], "the one that is ready, and no more");
  // The filter narrows a batch as it narrows a lease of one job.
  const editor = r.task({ role: "editor" });
  const writer = r.task();
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "cy", role: "editor" }, 4)), [editor.id]);
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "cy", kind: "tick" }, 4)), [], "the tick is not a task");
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "cy", kind: "task" }, 4)), [writer.id]);
});

test("the fairness rule holds inside a batch: a batch of four takes what four calls of its own would take, in their order", (t) => {
  // Ages that would let age alone serve every tick before any task.
  const one = rig(t);
  for (let index = 0; index < 2; index += 1) one.tick();
  one.world.clock.advance(60 * MINUTE);
  for (let index = 0; index < 2; index += 1) one.task();
  const batch = one.queue.leaseMany({ worker: "ann" }, 4);

  const two = rig(t);
  for (let index = 0; index < 2; index += 1) two.tick();
  two.world.clock.advance(60 * MINUTE);
  for (let index = 0; index < 2; index += 1) two.task();
  const singly = Array.from({ length: 4 }, () => two.queue.leaseNext({ worker: "ann" }));

  assert.deepEqual(batch.map((job) => [job.id, job.leasedBy]), singly.map((job) => [job?.id, job?.leasedBy]));
  assert.deepEqual(batch.map(kindOf), ["tick", "task", "tick", "task"], "the kinds alternate: a task never waits behind more than one tick of the batch");
  // What was leased last is kept for the next call, as it is after four calls.
  assert.deepEqual(query(one.world.ctx.ledger, "SELECT id, lastKind FROM queue_state"), [{ id: 1, lastKind: "task" }]);
  const last = one.tick();
  assert.deepEqual(idsOf([one.queue.leaseNext({ worker: "ben" })]), [last.id], "the next lease of one job goes to the tick, as after four calls");

  // A task that is the oldest job there is does not wait for the ticks of a batch to be given out: it is second.
  const s = rig(t);
  const task = s.task();
  s.world.clock.advance(MINUTE);
  for (let index = 0; index < 5; index += 1) s.tick();
  assert.deepEqual(idsOf(s.queue.leaseMany({ worker: "ann" }, 4)).slice(1, 2), [task.id]);
});

test("a count outside 1 to queue.batchMax is refused with a message that names the limit, and it ends nothing and leases nothing", (t) => {
  const r = rig(t);
  // A lease that ran out: the first step of a lease ends it. A call that is refused must not come that far.
  const stale = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(31 * MINUTE);
  const ready = [r.task(), r.task()];
  const before = r.kinds();
  for (const count of [5, 100, 0, -1, 1.5, Number.NaN]) {
    refusal(() => r.queue.leaseMany({ worker: "ben" }, count), 400, /one call leases 1 to 4 jobs \(queue\.batchMax\): this one asked for /);
  }
  assert.deepEqual([r.queue.get(stale.id)?.status, r.queue.get(stale.id)?.leasedBy], ["leased", "ann"], "the lease that ran out was not ended");
  for (const job of ready) assert.equal(r.queue.get(job.id)?.status, "queued");
  assert.deepEqual(r.kinds(), before, "and nothing was written");
  // The limit itself is allowed.
  for (const job of ready) r.task();
  assert.equal(r.queue.leaseMany({ worker: "ben" }, 4).length, 4);
});

test("the limit is queue.batchMax as it stands at each call", (t) => {
  const r = rig(t);
  const jobs = Array.from({ length: 6 }, () => r.task());
  refusal(() => r.queue.leaseMany({ worker: "ann" }, 5), 400, "one call leases 1 to 4 jobs (queue.batchMax): this one asked for 5");
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { batchMax: 6 });
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "ann" }, 5)), idsOf(jobs.slice(0, 5)), "read at each call: the count that was refused is allowed now");
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { batchMax: 1 });
  refusal(() => r.queue.leaseMany({ worker: "ben" }, 2), 400, "one call leases 1 to 1 jobs (queue.batchMax): this one asked for 2");
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "ben" }, 1)), idsOf(jobs.slice(5)));
  // One job at a time is not a batch, and the limit does not reach it.
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null);
});

test("one transaction: when a lease of the batch cannot be written, the leases before it are not kept, and nobody is told", async (t) => {
  // The event is the last write of a lease. The trigger closes the log to the second lease of the ledger.
  const trigger = "CREATE TRIGGER no_second_lease BEFORE INSERT ON events WHEN NEW.kind = 'job.leased' AND (SELECT COUNT(*) FROM events WHERE kind = 'job.leased') >= 1 BEGIN SELECT RAISE(ABORT, 'the log is closed'); END";

  // A lease of one job passes under it: the first lease is not the one the trigger stops.
  const s = rig(t);
  const alone = s.task();
  execute(s.world.ctx.ledger, trigger);
  assert.deepEqual(idsOf([s.queue.leaseNext({ worker: "ann" })]), [alone.id]);

  const r = rig(t);
  const jobs = [r.task(), r.task(), r.task()];
  const before = r.kinds();
  let told = 0;
  r.queue.onChange(() => {
    told += 1;
  });
  execute(r.world.ctx.ledger, trigger);
  assert.throws(() => r.queue.leaseMany({ worker: "ann" }, 3), /the log is closed/);
  for (const job of jobs) assert.equal(r.queue.get(job.id)?.status, "queued", "none of the three is leased");
  assert.deepEqual(r.attempts(), [], "no attempt was started");
  assert.deepEqual(r.kinds(), before, "and the event of the lease that was written first is not there either");
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT id, lastKind FROM queue_state"), [], "nothing was leased last");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(told, 0, "a batch that was undone tells nobody");

  execute(r.world.ctx.ledger, "DROP TRIGGER no_second_lease");
  assert.deepEqual(idsOf(r.queue.leaseMany({ worker: "ann" }, 3)), idsOf(jobs));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(told, 1, "and a batch that was kept tells once, as one change");
});

test("what a caller reads is told: limits() gives the batch of the settings, and a queue on the same ledger in another process refuses by it too", (t) => {
  const r = rig(t);
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { batchMax: 2 });
  assert.equal(r.queue.limits().batchMax, 2);
  const other = createQueue(r.world.reopen());
  const jobs = Array.from({ length: 3 }, () => r.task());
  refusal(() => other.leaseMany({ worker: "ben" }, 3), 400, "one call leases 1 to 2 jobs (queue.batchMax): this one asked for 3");
  assert.deepEqual(idsOf(other.leaseMany({ worker: "ben" }, 2)), idsOf(jobs.slice(0, 2)));
});
