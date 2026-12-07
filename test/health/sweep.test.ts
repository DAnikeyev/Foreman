// The sweep of the server (§6.20): it ends the leases that ran out first, and it opens one to-do, once
// for a job, when nobody comes for a ready job for `worker.idleMinutes`. The clock is the test's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso, recentEvents } from "../../src/core/index.ts";
import { createHealthSweep } from "../../src/health/index.ts";
import type { HealthSweep } from "../../src/health/index.ts";
import type { Job, Queue, TodoInput } from "../../src/jobs/index.ts";
import { IDLE, MINUTE, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** A sweep on the queue of the rig, with a limit a test can change while the sweep runs. */
function sweepOn(r: Rig, idleMinutes: () => number, queue: Queue = r.queue): HealthSweep {
  return createHealthSweep(r.world.ctx, queue, { idleMinutes: idleMinutes });
}

/** What a to-do is, as the queue made it. */
function made(todo: Job | undefined): unknown[] {
  assert.ok(todo !== undefined, "a to-do was opened");
  return [todo.kind, todo.status, todo.origin, todo.title, todo.note, todo.parentId, todo.onceKey, todo.role, todo.prompt, todo.availableAt, todo.attempts, todo.maxAttempts, todo.task, todo.writes];
}

test("5. the sweep opens the to-do, with its title, its note, its parent and its onceKey; a second sweep opens nothing", (t) => {
  const r = rig(t);
  const job = r.task({ title: "Write the notes" });
  const sweep = sweepOn(r, () => IDLE);
  assert.equal(sweep.sweep(), undefined, "nothing has waited long enough");
  r.world.clock.advance(IDLE * MINUTE - 1);
  assert.equal(sweep.sweep(), undefined, "one moment before the limit: nothing");
  assert.deepEqual(r.todos(), []);

  r.world.clock.advance(1);
  const title = `No worker has come for ${job.id} (Write the notes) for 30 min`;
  const opened = sweep.sweep();
  assert.deepEqual(made(opened), [
    "todo", "open", "health", title, "Start a worker: foreman worker --as <your worker name>", job.id, `nobody-came:${job.id}`, null, null, null, 0, 0, [title], [],
  ]);
  assert.equal(recentEvents(r.world.ctx.ledger, 1)[0]?.message, `${opened?.id} opened for the operator: ${title} (health)`);

  // A second sweep opens nothing: the to-do that is there is the one of that job, and it is given back as it is.
  const events = r.events();
  r.world.clock.advance(10 * MINUTE);
  const again = sweep.sweep();
  assert.deepEqual([again?.id, again?.createdAt, again?.status], [opened?.id, opened?.createdAt, "open"]);
  assert.deepEqual([r.todos().length, r.events()], [1, events]);

  // Once for a job, for ever (D42): closed by the operator while the job still waits, it is not opened again.
  r.queue.finishTodo(opened?.id as string);
  assert.equal(sweep.sweep()?.status, "done");
  assert.equal(r.todos().length, 1, "and nothing else was");
});

test("the title is cut as every title is, and the command in the note is the company's own", (t) => {
  const r = rig(t, { world: { company: { cli: "node fm.js", commands: { worker: "node fm.js work --name {worker}" } } } });
  const job = r.task({ title: "x".repeat(300) });
  r.world.clock.advance(IDLE * MINUTE);
  const opened = sweepOn(r, () => IDLE).sweep();
  assert.equal(job.title.length, 200, "the title of the job was cut when it was queued");
  assert.equal(opened?.title, `No worker has come for ${job.id} (${job.title}) for 30 min`.slice(0, 200));
  assert.equal(opened?.title.length, 200);
  assert.equal(opened?.note, "Start a worker: node fm.js work --name <your worker name>");
});

test("a visit since the job became ready keeps the to-do closed; the limit is read at each sweep", (t) => {
  const r = rig(t);
  r.task();
  let idle = IDLE;
  const sweep = sweepOn(r, () => idle);
  r.visit("ann", r.t0 + 5 * MINUTE);
  r.world.clock.advance(3 * 60 * MINUTE);
  assert.equal(sweep.sweep(), undefined, "a worker came at t0 + 5 min, after the job became ready: it is not nobody's coming");

  const s = rig(t);
  s.task();
  let limit = 30;
  const other = sweepOn(s, () => limit);
  s.world.clock.advance(10 * MINUTE);
  assert.equal(other.sweep(), undefined);
  limit = 5;
  assert.ok(other.sweep()?.title.endsWith("for 10 min"), "the limit in force now is the one the sweep keeps");
});

test("each job that nobody comes for has a to-do of its own, and the to-do of a job a worker took is left to the operator", (t) => {
  const r = rig(t);
  const sweep = sweepOn(r, () => IDLE);
  const first = r.task();
  r.world.clock.advance(IDLE * MINUTE);
  const opened = sweep.sweep();
  assert.equal(opened?.parentId, first.id);
  // A worker takes the first job: its to-do stays on the board until the operator ends it.
  r.queue.lease(first.id, "ann");
  const second = r.task();
  assert.equal(sweep.sweep(), undefined, "the second job has waited nothing");
  r.world.clock.advance(IDLE * MINUTE);
  const next = sweep.sweep();
  assert.deepEqual([next?.parentId, next?.onceKey, r.todos().map((todo) => todo.parentId)], [second.id, `nobody-came:${second.id}`, [first.id, second.id]]);
});

test("a job nobody comes for is one that is ready: one still in a backoff is not looked at, and its wait counts from when it became ready", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.queue.fail(job.id, "not now");
  const sweep = sweepOn(r, () => IDLE);
  r.world.clock.advance(30 * MINUTE);
  assert.equal(sweep.sweep(), undefined, "queued half an hour ago, and ready for 29 min of them");
  r.world.clock.advance(MINUTE);
  assert.deepEqual([sweep.sweep()?.onceKey, r.todos().length, r.todos()[0]?.parentId], [`nobody-came:${job.id}`, 1, job.id]);
  assert.ok(r.todos()[0]?.title.startsWith(`No worker has come for ${job.id} (${job.title}) for 30 min`));
});

test("a to-do and a parked job open nothing", (t) => {
  const r = rig(t);
  r.todo();
  const parked = r.task();
  r.queue.park(parked.id);
  r.world.clock.advance(5 * 60 * MINUTE);
  assert.equal(sweepOn(r, () => IDLE).sweep(), undefined);
  assert.equal(r.todos().length, 1);
});

test("22. the sweep ends a lease that ran out first: after sweep() the job is back in the queue with its backoff and its attempt is lease-expired, before any to-do is looked for", (t) => {
  const r = rig(t);
  const stuck = r.task();
  const waiting = r.task();
  r.queue.lease(stuck.id, "ann");
  r.world.clock.advance(31 * MINUTE);
  // What the sweep asks of the queue, in its order.
  const asked: string[] = [];
  const queue: Queue = {
    ...r.queue,
    expire: () => {
      asked.push("expire");
      return r.queue.expire();
    },
    oldestReady: () => {
      asked.push("oldestReady");
      return r.queue.oldestReady();
    },
    openTodo: (input: TodoInput) => {
      asked.push("openTodo");
      return r.queue.openTodo(input);
    },
  };
  const opened = sweepOn(r, () => IDLE, queue).sweep();
  assert.deepEqual(asked, ["expire", "oldestReady", "openTodo"]);
  const after = r.queue.get(stuck.id);
  assert.deepEqual(
    [after?.status, after?.attempts, after?.availableAt, after?.leasedBy, after?.leaseUntil, after?.error, after?.doneAt],
    ["queued", 1, iso(r.t0 + 32 * MINUTE), null, null, "after 1 attempt: the lease ran out", null],
  );
  assert.deepEqual(
    r.attempts().map((row) => [row.jobId, row.attempt, row.worker, row.outcome, row.startedAt, row.endedAt, row.wallMs]),
    [[stuck.id, 1, "ann", "lease-expired", iso(r.t0), iso(r.t0 + 30 * MINUTE), 30 * MINUTE]],
  );
  assert.deepEqual([opened?.parentId, r.queue.get(waiting.id)?.status], [waiting.id, "queued"], "and then the to-do was opened, for the job that waits");
});

test("a sweep with nothing to look for still ends the leases that ran out, and reads no setting", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(31 * MINUTE);
  let asked = 0;
  const opened = sweepOn(r, () => {
    asked += 1;
    return IDLE;
  }).sweep();
  const after = r.queue.get(job.id);
  // The job came back in a backoff of a minute: it is not ready, so nobody is looked for, and no setting is read.
  assert.deepEqual([opened, asked, after?.status, after?.availableAt], [undefined, 0, "queued", iso(r.t0 + 32 * MINUTE)]);
});
