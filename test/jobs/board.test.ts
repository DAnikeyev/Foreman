// What a list shows (§6.19): the order of the board, the filters, and the job that has waited longest.
// And the two shapes a job is shown in: whole to a worker, and without its prompt in a list. Last, the
// door of `onChange`: told after a change that committed, and never of one that was undone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso, recentEvents, tx } from "../../src/core/index.ts";
import type { Job, JobFilter, JobView } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";

/** The ids of what a list gives, or of whole jobs: a whole job is all a view is, and more. */
const ids = (jobs: JobView[]): string[] => jobs.map((one) => one.id);

test("30. onChange is called once for a change that succeeded and not for a refusal; the returned function removes the listener", async (t) => {
  const r = rig(t);
  let told = 0;
  const remove = r.queue.onChange(() => {
    told += 1;
  });
  const count = (expected: number, what: string): void => assert.equal(told, expected, what);

  const tick = r.tick();
  count(1, "a tick queued");
  const task = r.task();
  count(2, "a task queued");
  const todo = r.todo({ onceKey: "once" });
  count(3, "a to-do opened");

  // A refused call writes nothing and tells nobody.
  refusal(() => r.task({ prompt: "" }), 400, "a job needs a prompt");
  refusal(() => r.queue.cancel("j-99"), 404, "no job j-99");
  count(3, "after refusals");
  // And a call that found nothing to change is as quiet.
  assert.equal(r.queue.leaseNext({ worker: "ben", role: "nobody" }), null);
  assert.equal(r.queue.expire(), 0);
  assert.deepEqual(r.queue.openTodo({ title: "The same to-do", origin: "operator", onceKey: "once" }), todo, "a to-do that is there already is not opened again");
  count(3, "after calls that changed nothing");

  r.queue.leaseNext({ worker: "ann" });
  count(4, "a lease");
  r.queue.lease(task.id, "ann");
  count(5, "a lease by id");
  r.queue.fail(task.id, "not now");
  count(6, "a release");
  r.world.clock.advance(MINUTE);
  r.queue.retry(task.id);
  count(7, "a retry");
  r.queue.park(task.id);
  count(8, "a park");
  r.queue.cancel(task.id);
  count(9, "a cancellation");
  r.write(tick);
  await r.queue.complete(tick.id, r.report(tick));
  count(10, "an acceptance");
  r.queue.cancel(todo.id);
  count(11, "a to-do cancelled");
  // A sweep that ends one lease tells once, for the one change it made.
  const later = r.task();
  count(12, "a task queued");
  r.queue.lease(later.id, "ann");
  count(13, "another lease");
  r.world.clock.advance(31 * MINUTE);
  assert.equal(r.queue.expire(), 1);
  count(14, "a lease that ran out");
  // A refusal made after a change that committed tells of the change, and of nothing else.
  r.world.clock.advance(MINUTE);
  r.queue.lease(later.id, "ann");
  r.queue.cancel(later.id);
  const before = told;
  r.write(later);
  await refused(() => r.queue.complete(later.id, r.report(later)), 409, `${later.id} was cancelled by the operator while it ran`);
  count(before + 1, "the cancellation that the report made");
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null);

  remove();
  r.task();
  count(before + 1, "a listener that was removed hears nothing");
});

test("onChange: a change that takes several jobs with it tells once, a listener that fails changes nothing, and one of two listeners hears what the other hears", (t) => {
  const r = rig(t);
  const told: string[] = [];
  r.queue.onChange(() => told.push("first"));
  // What the listener writes to stderr is kept from the test's own output, and read here.
  const said: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    said.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  t.after(() => {
    process.stderr.write = write;
  });
  r.queue.onChange(() => {
    told.push("second, and it fails");
    throw new Error("the page is gone");
  });
  const parent = r.task();
  const child = r.task({ parentId: parent.id });
  const grandchild = r.todo({ parentId: child.id });
  told.length = 0;
  said.length = 0;
  assert.equal(r.queue.cancel(parent.id).status, "cancelled", "the change is committed, whatever a listener did");
  assert.deepEqual(told, ["first", "second, and it fails"], "each listener once for the one change, and the first is told though the second fails");
  assert.deepEqual([r.queue.get(child.id)?.status, r.queue.get(grandchild.id)?.status], ["cancelled", "cancelled"]);
  assert.equal(said.length, 1);
  assert.match(said[0] ?? "", /a listener of the queue's onChange failed: the page is gone/);
});

test("onChange: a change of the queue joined to a transaction of a caller tells only when that transaction has committed", async (t) => {
  const r = rig(t);
  let told = 0;
  r.queue.onChange(() => {
    told += 1;
  });
  // Undone with the caller's change: nothing is there, and nobody is told.
  assert.throws(() =>
    tx(r.world.ctx.ledger, () => {
      r.task();
      throw new Error("the caller's change is undone");
    }),
  );
  await Promise.resolve();
  assert.equal(told, 0);
  assert.equal(r.queue.list().length, 0, "the job is not there");

  // Committed with the caller's change: told once, after it, by the next microtask.
  const made = tx(r.world.ctx.ledger, () => r.task());
  assert.equal(told, 0, "not while the caller's transaction is open");
  await Promise.resolve();
  assert.equal(told, 1);
  assert.deepEqual(ids(r.queue.list()), [made.id]);

  // A read is no change.
  r.queue.list();
  assert.equal(r.queue.oldestReady()?.id, made.id);
  assert.equal(told, 1);
});

/** Lets the event loop turn once. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("onChange tells nobody while a transaction of the caller is still open: told when it commits, and never when it is undone", async (t) => {
  const r = rig(t);
  let told = 0;
  r.queue.onChange(() => {
    told += 1;
  });
  // A caller that holds a transaction open across turns of the event loop. The kernel's own tx never
  // does: a change of the queue inside one is told when the transaction has ended, and not before.
  const db = r.world.ctx.ledger.db;
  db.exec("BEGIN IMMEDIATE");
  const kept = r.task();
  for (let look = 0; look < 5; look += 1) await turn();
  assert.equal(told, 0, "the transaction is open still: what it wrote may yet be undone");
  db.exec("COMMIT");
  await turn();
  await turn();
  assert.equal(told, 1, "committed: told once, after it");

  db.exec("BEGIN IMMEDIATE");
  r.task();
  for (let look = 0; look < 5; look += 1) await turn();
  assert.equal(told, 1);
  db.exec("ROLLBACK");
  for (let look = 0; look < 5; look += 1) await turn();
  assert.deepEqual([told, ids(r.queue.list())], [1, [kept.id]], "undone: nobody is told, and the job is not there");

  // The queue goes on as before: a change of its own is told at once.
  const later = r.task();
  assert.equal(told, 2);
  assert.deepEqual(ids(r.queue.list()), [kept.id, later.id]);
});

test("34. the prompt of a handout is the whole prompt; a view has none", (t) => {
  const r = rig(t);
  const prompt = "# Task j-1: A task\n\nWrite the report.\n\nName the source.\n";
  const lines = ["Write the report.", "Name the source."];
  const first = r.task({ prompt, task: lines });
  const taken = r.queue.leaseNext({ worker: "ann" });
  assert.deepEqual([taken?.id, taken?.prompt, taken?.promptChars, taken?.task, taken?.result], [first.id, prompt, prompt.length, lines, null], "a worker is handed the whole prompt");
  const second = r.task({ prompt, task: lines });
  const byId = r.queue.lease(second.id, "page");
  assert.deepEqual([byId.id, byId.prompt], [second.id, prompt], "by either road");

  // What a list shows is a view (JobView): the job without its prompt and without its task lines.
  const [view, other] = r.queue.list();
  assert.deepEqual([view?.id, other?.id], [first.id, second.id]);
  assert.equal("prompt" in (view as object), false);
  assert.equal("task" in (view as object), false);
  assert.deepEqual(Object.keys(view ?? {}).sort(), Object.keys(first).filter((name) => name !== "prompt" && name !== "task").sort());
  const whole = r.queue.get(first.id) as Job;
  const { prompt: _prompt, task: _task, ...asAView } = whole;
  assert.deepEqual(JSON.parse(JSON.stringify(view)), asAView, "and every other field is the job's");
  assert.equal(view?.promptChars, prompt.length, "it still says how long the prompt is");
  // The type says the same, and the typecheck holds it: what a list gives has neither.
  const saidByType: "prompt" extends keyof JobView ? "has a prompt" : "has no prompt" = "has no prompt";
  const saidOfTask: "task" extends keyof JobView ? "has task lines" : "has no task lines" = "has no task lines";
  assert.deepEqual([saidByType, saidOfTask], ["has no prompt", "has no task lines"]);
  // A job whole is `get`.
  assert.equal(r.queue.get(first.id)?.prompt, prompt);
});

test("the board's order (§6.19): what is ready, each kind as the leases serve it and together by age; then the backoff; then parked; then leased; then open; then the ended, newest first", (t) => {
  const r = rig(t);
  const tickOld = r.tick();
  r.world.clock.advance(MINUTE);
  const taskOfTimer = r.task({ origin: "timer" });
  r.world.clock.advance(MINUTE);
  const taskAsked = r.task();
  r.world.clock.advance(MINUTE);
  const tickYoung = r.tick();
  const backoffNear = r.task();
  r.queue.lease(backoffNear.id, "a");
  r.queue.fail(backoffNear.id, "no");
  r.world.clock.advance(30_000);
  const backoffFar = r.task();
  r.queue.lease(backoffFar.id, "b");
  r.queue.fail(backoffFar.id, "no");
  const parkedOld = r.task();
  r.queue.park(parkedOld.id);
  const leasedOld = r.task();
  r.queue.lease(leasedOld.id, "c");
  const parkedYoung = r.task();
  r.queue.park(parkedYoung.id);
  const leasedYoung = r.task();
  r.queue.lease(leasedYoung.id, "d");
  const openOld = r.todo();
  const openYoung = r.todo();
  const endedOld = r.task();
  r.queue.cancel(endedOld.id);
  r.world.clock.advance(10_000);
  const endedNew = r.task();
  r.queue.cancel(endedNew.id);

  assert.deepEqual(ids(r.queue.list()), ids([tickOld, taskAsked, taskOfTimer, tickYoung, backoffNear, backoffFar, parkedOld, parkedYoung, leasedOld, leasedYoung, openOld, openYoung, endedNew, endedOld]));

  // The board never changes with a lease: the order is a rule, and not what was leased last.
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, tickOld.id, "and what stands first is what the first lease takes");
  assert.deepEqual(ids(r.queue.list()), ids([taskAsked, taskOfTimer, tickYoung, backoffNear, backoffFar, parkedOld, parkedYoung, tickOld, leasedOld, leasedYoung, openOld, openYoung, endedNew, endedOld]));

  // Between a tick and a task of one moment, the tick.
  const s = rig(t);
  const task = s.task();
  const tick = s.tick();
  assert.deepEqual(ids(s.queue.list()), [tick.id, task.id]);
});

test("a list is narrowed by status, kind, role, run and parent, cut to its limit, and keeps the order of the board", (t) => {
  const r = rig(t);
  const tick = r.tick();
  const task = r.task();
  const child = r.task({ role: "editor", parentId: task.id });
  r.queue.park(child.id);
  r.todo();
  const by = (filter: JobFilter): string[] => ids(r.queue.list(filter));
  assert.deepEqual(by({ status: "queued" }), [tick.id, task.id]);
  assert.deepEqual(by({ status: ["queued", "parked"] }), [tick.id, task.id, child.id]);
  assert.deepEqual(by({ status: ["parked", "queued"] }), [tick.id, task.id, child.id], "the order of the board, whatever the order of the list");
  assert.deepEqual(by({ kind: "tick" }), [tick.id]);
  assert.deepEqual(by({ kind: ["todo"] }), ["j-4"]);
  assert.deepEqual(by({ kind: ["tick", "todo"] }), [tick.id, "j-4"]);
  assert.deepEqual(by({ role: "editor" }), [child.id]);
  assert.deepEqual(by({ runId: "r-1" }), [tick.id]);
  assert.deepEqual(by({ parentId: task.id }), [child.id]);
  assert.deepEqual(by({ status: "queued", kind: "task" }), [task.id]);
  assert.deepEqual(by({ limit: 2 }), [tick.id, task.id]);
  assert.deepEqual(by({ limit: 0 }), []);
  assert.deepEqual(by({ status: [] }), [], "a list that is empty keeps nothing");
  assert.deepEqual(by({ role: "nobody" }), []);
  assert.equal(r.queue.list({ limit: 1.9 }).length, 1);

  // At the most 200 unless a limit is given, and they are the first 200 of the board.
  const s = rig(t);
  const many = Array.from({ length: 205 }, () => s.todo());
  assert.deepEqual(ids(s.queue.list()), ids(many.slice(0, 200)));
  assert.deepEqual(ids(s.queue.list({ limit: 1000 })).length, 205);
});

test("of the ended, a list reads only what it can show: the open ones stand first, and the ended follow newest first, whatever narrows them", (t) => {
  const r = rig(t);
  const waiting = r.task();
  const ended = Array.from({ length: 12 }, () => r.task());
  // Ended one after another, a minute apart.
  for (const job of ended) {
    r.queue.cancel(job.id);
    r.world.clock.advance(MINUTE);
  }
  const newest = (howMany: number): string[] => ended.slice(-howMany).reverse().map((job) => job.id);
  assert.deepEqual(ids(r.queue.list({ limit: 6 })), [waiting.id, ...newest(5)], "the limit counts the open ones with them");
  assert.deepEqual(ids(r.queue.list({ limit: 1 })), [waiting.id]);
  assert.deepEqual(ids(r.queue.list({ status: "cancelled", limit: 3 })), newest(3));
  assert.deepEqual(ids(r.queue.list({ status: ["queued", "failed"] })), [waiting.id]);
  assert.deepEqual(ids(r.queue.list({ status: ["failed", "cancelled"], limit: 2 })), newest(2));
  assert.deepEqual(ids(r.queue.list({ status: "cancelled", kind: "tick" })), []);
  assert.deepEqual(ids(r.queue.list({ status: "done" })), []);
  // A to-do that was done is among the ended too, at its place by when it ended.
  const todo = r.todo();
  r.queue.finishTodo(todo.id);
  assert.deepEqual(ids(r.queue.list({ limit: 2 })), [waiting.id, todo.id]);
});

test("oldestReady is the ready job that has been ready the longest, and a job still in a backoff is not ready", (t) => {
  const r = rig(t);
  assert.equal(r.queue.oldestReady(), undefined);
  const first = r.task();
  r.world.clock.advance(MINUTE);
  const second = r.task();
  r.world.clock.advance(MINUTE);
  const third = r.task();
  assert.deepEqual([r.queue.oldestReady()?.id, first.availableAt, third.availableAt], [first.id, iso(r.t0), iso(r.t0 + 2 * MINUTE)]);
  // The first fails and comes back later than the others: it has not been ready as long as they have.
  r.queue.lease(first.id, "ann");
  const failed = r.queue.fail(first.id, "no");
  const back = Date.parse(String(failed.availableAt));
  assert.equal(r.queue.oldestReady()?.id, second.id, "the first is in a backoff now");
  r.world.clock.advance(back - r.world.clock.now() + MINUTE);
  assert.deepEqual(
    [first, second, third].map((job) => r.queue.get(job.id)?.availableAt),
    [iso(back), iso(r.t0 + MINUTE), iso(r.t0 + 2 * MINUTE)],
    "and back, it is ready since later than both",
  );
  assert.equal(r.queue.oldestReady()?.id, second.id);
  // A parked job and a to-do are not ready.
  r.queue.park(second.id);
  assert.equal(r.queue.oldestReady()?.id, third.id);
  assert.equal(r.queue.list({ status: "parked" })[0]?.id, second.id);
});
