// A job taken from the queue (J3): the lease, what is ready and what is not, who may take what, and
// the lease the settings give at each lease (§6.2.4, §6.2.5, §6.2.13).
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, iso, tx } from "../../src/core/index.ts";
import { createQueue, DEFAULT_QUEUE_LIMITS, QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, rig } from "./helpers/queue.ts";

test("3. leaseNext on an empty queue gives null", (t) => {
  const r = rig(t);
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null);
  // A to-do waits for a person: it is not work a worker takes, and taking nothing writes nothing.
  const todo = r.todo();
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null);
  assert.deepEqual(r.kinds(), ["job.opened"]);
  assert.equal(r.queue.get(todo.id)?.status, "open");
});

test("4. leaseNext leases the oldest: leasedBy, leaseUntil is 30 min ahead, attempts is 1, a job_attempts row with outcome = running, and the event job.leased", (t) => {
  const r = rig(t);
  const older = r.tick();
  r.world.clock.advance(MINUTE);
  const newer = r.tick();
  const at = r.world.clock.now();
  const job = r.queue.leaseNext({ worker: "ann" });
  assert.equal(job?.id, older.id, "the oldest first");
  assert.deepEqual(
    [job?.status, job?.leasedBy, job?.leaseUntil, job?.attempts, job?.error],
    ["leased", "ann", iso(at + 30 * MINUTE), 1, null],
  );
  // The job comes whole: a worker needs nothing else to do the work and to report.
  assert.deepEqual([job?.prompt, job?.promptChars, job?.task, job?.writes], [older.prompt, older.promptChars, older.task, older.writes]);
  assert.deepEqual(r.queue.get(older.id), job);
  assert.deepEqual(r.attempts(), [{ jobId: older.id, attempt: 1, worker: "ann", startedAt: iso(at), endedAt: null, wallMs: null, outcome: "running", reported: null, error: null, refusals: null }]);
  assert.deepEqual(r.kinds(), ["job.created", "job.created", "job.leased"]);
  assert.equal(r.messages().at(-1), `${older.id} leased by ann (attempt 1)`);
  assert.equal(r.queue.get(newer.id)?.status, "queued", "one job a call");
  assert.equal(r.queue.leaseNext({ worker: "ben" })?.id, newer.id);
  // A leased job is not handed out twice.
  assert.equal(r.queue.leaseNext({ worker: "cy" }), null);
  assert.equal(r.queue.leaseNext({ worker: "cy" }), null, "and the looks that find nothing write nothing");
  assert.equal(r.attempts().length, 2);
});

test("5. a job in a backoff is not leased; it is when the clock passes its availableAt", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(MINUTE);
  r.queue.fail(job.id, "could not write the report");
  const until = r.world.clock.now() + MINUTE;
  assert.equal(r.queue.get(job.id)?.availableAt, iso(until));
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null, "not before the backoff is over");
  r.world.clock.advance(MINUTE - 1);
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null, "and not one moment before");
  r.world.clock.advance(1);
  const second = r.queue.leaseNext({ worker: "ben" });
  assert.deepEqual([second?.id, second?.attempts, second?.leasedBy, second?.availableAt, second?.leaseUntil], [job.id, 2, "ben", iso(until), iso(until + 30 * MINUTE)]);
  // The first attempt is kept under the second, each with what the worker said.
  assert.deepEqual(
    r.attempts().map((one) => [one.attempt, one.worker, one.outcome, one.error, one.endedAt]),
    [[1, "ann", "failed", "could not write the report", iso(r.t0 + MINUTE)], [2, "ben", "running", null, null]],
  );
});

test('9. kind: "task" never gives a tick; role keeps only that role\'s jobs', (t) => {
  const r = rig(t);
  const tick = r.tick();
  const task = r.task();
  const other = r.task({ role: "editor" });
  assert.equal(r.queue.leaseNext({ worker: "ann", kind: "task" })?.id, task.id);
  assert.equal(r.queue.leaseNext({ worker: "ann", kind: "task" })?.id, other.id);
  assert.equal(r.queue.leaseNext({ worker: "ann", kind: "task" }), null, "a tick is never given to a worker who asks for tasks");
  assert.equal(r.queue.get(tick.id)?.status, "queued");
  assert.equal(r.queue.leaseNext({ worker: "ben", kind: "tick" })?.id, tick.id);
  assert.equal(r.queue.leaseNext({ worker: "ben", kind: "tick" }), null);

  // Only the jobs of one role, ticks and tasks alike.
  const s = rig(t);
  const taskOfEditor = s.task({ role: "editor" });
  const taskOfWriter = s.task({ role: "writer" });
  const tickOfEditor = s.tick({ role: "editor" });
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "nobody" }), null);
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "writer" })?.id, taskOfWriter.id);
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "writer" }), null);
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "editor" })?.id, tickOfEditor.id, "the tick: the kind leased last was a task");
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "editor" })?.id, taskOfEditor.id);
  assert.equal(s.queue.leaseNext({ worker: "ann", role: "editor" }), null);
});

test("10. within a kind, a job the operator queued later goes before one a timer queued", (t) => {
  const r = rig(t);
  const scheduled = r.task({ origin: "timer" });
  const followed = r.task({ origin: "report" });
  r.world.clock.advance(5 * MINUTE);
  const asked = r.task({ origin: "operator" });
  const runNow = r.tick();
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, runNow.id, "the tick: nothing was ever leased");
  // What a timer queued goes last in its kind, though it is the oldest job there is.
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, followed.id, "and among the rest, the oldest first");
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, asked.id);
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, scheduled.id);
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null);
});

test("11. a to-do is never leased", (t) => {
  const r = rig(t);
  const todo = r.todo();
  r.tick();
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.kind, "tick");
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null, "the to-do is left for the operator");
  refusal(() => r.queue.lease(todo.id, "ann"), 409, `${todo.id} cannot be leased now: it is open`);
  assert.deepEqual([r.queue.get(todo.id)?.status, r.attempts().length], ["open", 1], "the one attempt is the tick's");
  // Done, the to-do is still not work: nothing of it is ever leased.
  r.queue.finishTodo(todo.id);
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null);
});

test("31. leaseMinutes changed between two leases changes the second lease only", (t) => {
  const r = rig(t);
  const first = r.task();
  const second = r.task();
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.leaseUntil, iso(r.t0 + 30 * MINUTE));
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { leaseMinutes: 45 });
  r.world.clock.advance(MINUTE);
  const later = r.queue.leaseNext({ worker: "ann" });
  assert.equal(later?.id, second.id);
  assert.equal(later?.leaseUntil, iso(r.t0 + 46 * MINUTE), "the lease in force when it was taken");
  assert.equal(r.queue.get(first.id)?.leaseUntil, iso(r.t0 + 30 * MINUTE), "a lease already taken is not touched");

  // The same through the limits a caller gives: read at each lease, never kept.
  let minutes = 10;
  const s = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, leaseMinutes: minutes }) } });
  s.task();
  s.task();
  assert.equal(s.queue.leaseNext({ worker: "ann" })?.leaseUntil, iso(s.t0 + 10 * MINUTE));
  minutes = 90;
  assert.equal(s.queue.leaseNext({ worker: "ann" })?.leaseUntil, iso(s.t0 + 90 * MINUTE));
});

test("lease leases one job that is ready now by its id, and refuses every other one with why (§6.2.13)", async (t) => {
  const r = rig(t);
  const ready = r.task();
  const taken = r.queue.lease(ready.id, "page");
  assert.deepEqual([taken.id, taken.status, taken.leasedBy, taken.attempts, taken.prompt], [ready.id, "leased", "page", 1, ready.prompt]);
  refusal(() => r.queue.lease(ready.id, "ben"), 409, `${ready.id} cannot be leased now: it is leased by page`);
  refusal(() => r.queue.lease("j-99", "ann"), 404, "no job j-99");

  // Every status a job can be in but ready says which one it is.
  const parked = r.task();
  r.queue.park(parked.id);
  refusal(() => r.queue.lease(parked.id, "ann"), 409, `${parked.id} cannot be leased now: it is parked`);
  const backoff = r.task();
  r.queue.lease(backoff.id, "cy");
  r.queue.fail(backoff.id, "not now");
  refusal(() => r.queue.lease(backoff.id, "ann"), 409, `${backoff.id} cannot be leased now: it is queued until ${iso(r.t0 + MINUTE)}`);
  const toDo = r.todo();
  refusal(() => r.queue.lease(toDo.id, "ann"), 409, `${toDo.id} cannot be leased now: it is open`);
  const cancelled = r.task();
  r.queue.cancel(cancelled.id);
  refusal(() => r.queue.lease(cancelled.id, "ann"), 409, `${cancelled.id} cannot be leased now: it is cancelled`);
  const done = r.task();
  r.queue.lease(done.id, "ann");
  r.write(done);
  await r.queue.complete(done.id, r.report(done));
  refusal(() => r.queue.lease(done.id, "ben"), 409, `${done.id} cannot be leased now: it is done`);

  // The refused calls wrote nothing: the leases are the three that were made.
  assert.deepEqual(
    r.attempts().map((one) => [one.jobId, one.worker]),
    [[ready.id, "page"], [backoff.id, "cy"], [done.id, "ann"]],
  );

  // And a job out of attempts.
  const f = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 1 }) } });
  const failed = f.task();
  f.queue.lease(failed.id, "cy");
  f.queue.fail(failed.id, "not this time");
  refusal(() => f.queue.lease(failed.id, "ann"), 409, `${failed.id} cannot be leased now: it is failed`);
});

test("a job is leased to a name: a name that is empty is refused, and one is kept trimmed", (t) => {
  const r = rig(t);
  const job = r.task();
  const why = "every job is leased to a name: give the worker's name";
  refusal(() => r.queue.leaseNext({ worker: "" }), 400, why);
  refusal(() => r.queue.leaseNext({ worker: "  " }), 400, why);
  refusal(() => r.queue.lease(job.id, ""), 400, why);
  assert.deepEqual(r.attempts(), [], "nothing was leased");
  assert.equal(r.queue.leaseNext({ worker: " ann " })?.leasedBy, "ann");
});

test("a lease made inside a transaction of a caller is part of it: undone with it, down to the kind leased last, and told to nobody; committed with it, another process goes on from what it wrote", async (t) => {
  const r = rig(t);
  let told = 0;
  r.queue.onChange(() => {
    told += 1;
  });
  const tick = r.tick();
  const task = r.task();
  told = 0;
  // The worker loop notes the visit and leases in one transaction (§6.13).
  assert.throws(() =>
    tx(r.world.ctx.ledger, () => {
      r.queue.leaseNext({ worker: "ann" });
      throw new Error("the caller's change is undone");
    }),
  );
  await Promise.resolve();
  assert.deepEqual([r.queue.get(tick.id)?.status, r.attempts().length, r.kinds(), told], ["queued", 0, ["job.created", "job.created"], 0], "nothing of the lease is there, and nobody was told");

  // Committed with the caller's change: told once, after it.
  const taken = tx(r.world.ctx.ledger, () => r.queue.leaseNext({ worker: "ann" }));
  assert.equal(taken?.id, tick.id);
  assert.equal(told, 0, "not while the caller's transaction is open");
  await Promise.resolve();
  assert.equal(told, 1);

  // What it wrote is the ledger's, the kind leased last with it: another process takes the other kind.
  assert.equal(createQueue(r.world.reopen()).leaseNext({ worker: "ben" })?.id, task.id);
  assert.deepEqual([r.queue.get(tick.id)?.leasedBy, r.queue.get(task.id)?.leasedBy], ["ann", "ben"]);
});

test("a lease may be narrowed to some roles, or to all but some (§6.12): with both, a job of a role of neither list is not taken; an empty list takes nothing; a lease that names no list takes every job, as before", (t) => {
  const r = rig(t);
  const writer = r.task();
  const editor = r.task({ role: "editor" });
  const tick = r.tick();
  assert.deepEqual(
    [
      r.queue.leaseNext({ worker: "ann", roles: [] }),
      r.queue.leaseNext({ worker: "ann", roles: ["clerk"] }),
      r.queue.leaseNext({ worker: "ann", exceptRoles: ["writer", "editor"] }),
      r.queue.leaseNext({ worker: "ann", roles: ["writer"], exceptRoles: ["writer"] }),
      r.kinds(),
    ],
    [null, null, null, null, ["job.created", "job.created", "job.created"]],
    "a look that takes nothing writes nothing",
  );
  // Only the editor's task; the tick goes second when a task was leased last, whatever list is given.
  assert.equal(r.queue.leaseNext({ worker: "ann", roles: ["editor"] })?.id, editor.id);
  assert.equal(r.queue.leaseNext({ worker: "ben", exceptRoles: ["editor"] })?.id, tick.id);
  assert.equal(r.queue.leaseNext({ worker: "cy", exceptRoles: ["editor"] })?.id, writer.id);
  assert.deepEqual(
    r.queue.list({ status: "leased" }).map((job) => [job.id, job.leasedBy]),
    [[writer.id, "cy"], [editor.id, "ann"], [tick.id, "ben"]],
  );
});
