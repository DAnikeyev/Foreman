// The fairness rule (§6.2.4): between a tick and a task that are both ready, the kind that was leased
// last goes second. A hundred ready ticks never keep one task waiting behind more than one lease. The
// rule holds for workers in other processes too, because the kind leased last lives in the ledger.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { query } from "../../src/core/index.ts";
import { MINUTE, rig } from "./helpers/queue.ts";

const kindOf = (job: Job | null): string | undefined => job?.kind;

test("6. fairness: a tick and a task ready, and the last lease was a tick: the task goes first; and the other way round", (t) => {
  const r = rig(t);
  r.tick();
  r.task();
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "tick", "nothing was ever leased: the tick goes first");

  // A tick was leased last, and the new tick is the older of the two: the task still goes first.
  r.tick();
  r.world.clock.advance(10 * MINUTE);
  r.task();
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "task");

  // A task was leased last, and the new task is the older of the two: the tick goes first.
  r.task();
  r.world.clock.advance(10 * MINUTE);
  r.tick();
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "tick");
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "task");
});

test("7. fairness over five leases: the kinds alternate, whatever the ages of the jobs", (t) => {
  // Ages that would let age alone serve every tick before any task: the ticks are an hour older.
  const r = rig(t);
  for (let index = 0; index < 5; index += 1) r.tick();
  r.world.clock.advance(60 * MINUTE);
  for (let index = 0; index < 5; index += 1) r.task();
  const taken = Array.from({ length: 10 }, () => r.queue.leaseNext({ worker: "ann" }));
  assert.deepEqual(taken.map(kindOf), ["tick", "task", "tick", "task", "tick", "task", "tick", "task", "tick", "task"]);

  // And with one kind far older than the other, the same: it is the rule and not the age that decides.
  const s = rig(t);
  for (let index = 0; index < 3; index += 1) s.task();
  s.world.clock.advance(24 * 60 * MINUTE);
  for (let index = 0; index < 3; index += 1) s.tick();
  assert.deepEqual(
    Array.from({ length: 6 }, () => s.queue.leaseNext({ worker: "ann" })).map(kindOf),
    ["tick", "task", "tick", "task", "tick", "task"],
  );
});

test("8. fairness survives a new process: a second Queue on the same ledger continues the alternation", (t) => {
  const r = rig(t);
  r.tick();
  r.task();
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "tick");

  // What another process is: a context of its own on the same root and the same clock.
  const other = createQueue(r.world.reopen());
  r.tick();
  r.task();
  assert.equal(kindOf(other.leaseNext({ worker: "ben" })), "task", "the second process finds that a tick was leased last");
  r.tick();
  r.task();
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "tick", "and the first finds what the second leased");
  r.tick();
  r.task();
  assert.equal(kindOf(other.leaseNext({ worker: "ben" })), "task");

  // What keeps it is one row of the ledger, not anything a process keeps to itself.
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT id, lastKind FROM queue_state"), [{ id: 1, lastKind: "task" }]);
});

test("35. nothing was ever leased (lastKind is null) and a tick and a task are ready: the tick goes first", (t) => {
  const r = rig(t);
  const task = r.task();
  r.world.clock.advance(3 * 60 * MINUTE);
  const tick = r.tick();
  const taken = r.queue.leaseNext({ worker: "ann" });
  assert.deepEqual([kindOf(taken), taken?.id], ["tick", tick.id], "a tick holds a run, which goes on only through it");
  assert.equal(r.queue.get(task.id)?.status, "queued");
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "task");
});

test("39. a hundred ready ticks and one task: the first lease takes a tick and the second the task, whatever the ages; the task never waits behind more than one lease", (t) => {
  const r = rig(t);
  // The task is the oldest job there is, and every tick is ready behind it.
  const task = r.task();
  r.world.clock.advance(MINUTE);
  const ticks = Array.from({ length: 100 }, () => r.tick());
  const taken = Array.from({ length: 4 }, () => r.queue.leaseNext({ worker: "ann" }));
  assert.deepEqual(
    taken.map(kindOf),
    ["tick", "task", "tick", "tick"],
  );
  assert.equal(taken[1]?.id, task.id, "behind one lease, and no more");

  // Tasks that come in among the ticks are each served between two ticks: the kinds alternate to the end.
  const s = rig(t);
  for (let index = 0; index < 100; index += 1) s.tick();
  for (let index = 0; index < 5; index += 1) s.task();
  const kinds = Array.from({ length: 12 }, () => s.queue.leaseNext({ worker: "ann" })).map(kindOf);
  assert.deepEqual(kinds, ["tick", "task", "tick", "task", "tick", "task", "tick", "task", "tick", "task", "tick", "tick"]);
  // The rest is ticks, and each tick is handed out once.
  const rest = Array.from({ length: 100 }, () => s.queue.leaseNext({ worker: "ann" }));
  assert.deepEqual([...kinds, ...rest.map(kindOf)].filter((kind) => kind === "tick").length, 100);
  assert.ok(rest.every((job) => job === null || job.kind === "tick"));
  assert.equal(s.queue.leaseNext({ worker: "ann" }), null);
});

test("a lease by its id counts for the rule too: the page taking a task makes the next lease a tick", (t) => {
  const r = rig(t);
  const tick = r.tick();
  const task = r.task();
  assert.equal(r.queue.lease(task.id, "page").id, task.id);
  assert.equal(kindOf(r.queue.leaseNext({ worker: "ann" })), "tick");
  const tickAgain = r.tick();
  const taskAgain = r.task();
  r.queue.lease(tickAgain.id, "page");
  const last = r.queue.leaseNext({ worker: "ann" });
  assert.deepEqual([kindOf(last), last?.id], ["task", taskAgain.id]);
});
