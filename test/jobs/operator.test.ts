// What the operator does with a job (§6.2.9, §6.2.10) and the to-dos that wait for them (§6.2.11):
// cancel and its cascade, park and retry, and the to-dos, which nobody leases.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso, recentEvents } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, refused, rig, RUN, rowOf } from "./helpers/queue.ts";

type Rig = ReturnType<typeof rig>;

const ONLY_CANCEL = "only a queued, leased, parked, failed or open job can be cancelled";
const ONLY_RETRY = "only a queued, parked or failed task can be retried";

/** A task that failed out of attempts, as the queue makes it: three attempts, each ended by a report of failure. */
function failedTask(r: Rig): string {
  const job = r.task();
  for (const reason of ["one", "two", "three"]) {
    r.queue.lease(job.id, "ann");
    const after = r.queue.fail(job.id, reason);
    r.world.clock.advance(Date.parse(String(after.availableAt)) - r.world.clock.now() + MINUTE);
  }
  return job.id;
}

test("24. cancel: a queued job at once; a leased job gets cancelRequested and stays leased; then fail, complete and expire each make it cancelled; a done job is refused", async (t) => {
  const r = rig(t);
  const queued = r.task();
  const atOnce = r.queue.cancel(queued.id);
  assert.deepEqual([atOnce.status, atOnce.doneAt, atOnce.error, atOnce.cancelRequested], ["cancelled", iso(r.t0), null, false]);
  assert.equal(r.messages().at(-1), `${queued.id} cancelled by the operator`);

  // A worker holds it: the cancellation is asked for, and the job stays with the worker.
  const byFail = r.task();
  r.queue.leaseNext({ worker: "ann" });
  const asked = r.queue.cancel(byFail.id);
  assert.deepEqual([asked.status, asked.cancelRequested, asked.leasedBy, asked.doneAt, asked.attempts], ["leased", true, "ann", null, 1]);
  assert.equal(r.messages().at(-1), `${byFail.id}: cancel asked while ann holds it`);
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null, "nobody else is given it");
  // Asked for again, it is left alone: a job is marked once, and the log says it once.
  const askedBefore = r.messages().length;
  assert.deepEqual(r.queue.cancel(byFail.id), asked);
  assert.equal(r.messages().length, askedBefore);
  refusal(() => r.queue.fail(byFail.id, "giving up"), 409, `${byFail.id} was cancelled by the operator while it ran`);
  const afterFail = r.queue.get(byFail.id);
  assert.deepEqual([afterFail?.status, afterFail?.doneAt, afterFail?.error, afterFail?.leasedBy], ["cancelled", iso(r.t0), null, null]);

  // It reports success: the report is not accepted, and the job is cancelled.
  const byComplete = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.cancel(byComplete.id);
  r.write(byComplete);
  await refused(() => r.queue.complete(byComplete.id, r.report(byComplete)), 409, `${byComplete.id} was cancelled by the operator while it ran`);
  assert.deepEqual([r.queue.get(byComplete.id)?.status, r.queue.get(byComplete.id)?.result], ["cancelled", null], "nothing of the report was accepted");
  assert.equal(r.messages().at(-1), `${byComplete.id} cancelled by the operator`);

  // It never reports: its lease runs out, and the job is cancelled, not put back in the queue.
  const byExpire = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.cancel(byExpire.id);
  assert.equal(r.queue.expire(), 0, "its lease has time left");
  r.world.clock.advance(30 * MINUTE);
  assert.equal(r.queue.expire(), 1);
  assert.equal(r.queue.get(byExpire.id)?.status, "cancelled");
  r.world.clock.advance(24 * 60 * MINUTE);
  assert.equal(r.queue.leaseNext({ worker: "ben" }), null, "and it is never leased again");

  // Each attempt says how it ended, as far as a worker said.
  assert.deepEqual(
    r.attempts().map((one) => [one.jobId, one.outcome, one.error, one.wallMs]),
    [[byFail.id, "cancelled", "giving up", 0], [byComplete.id, "cancelled", null, 0], [byExpire.id, "cancelled", "the lease ran out", 30 * MINUTE]],
  );
  // Asked for three times, and ended three times.
  assert.deepEqual(
    recentEvents(r.world.ctx.ledger).reverse().filter((one) => one.kind === "job.cancelled").map((one) => one.message),
    [`${queued.id} cancelled by the operator`, `${byFail.id}: cancel asked while ann holds it`, `${byFail.id} cancelled by the operator`, `${byComplete.id}: cancel asked while ann holds it`, `${byComplete.id} cancelled by the operator`, `${byExpire.id}: cancel asked while ann holds it`, `${byExpire.id} cancelled by the operator`],
  );

  // A job that ended for good is refused, and the refusal writes nothing.
  const done = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(done);
  await r.queue.complete(done.id, r.report(done));
  const before = r.messages().length;
  refusal(() => r.queue.cancel(done.id), 409, `${done.id} is done: ${ONLY_CANCEL}`);
  refusal(() => r.queue.cancel(queued.id), 409, `${queued.id} is cancelled: ${ONLY_CANCEL}`);
  refusal(() => r.queue.cancel("j-99"), 404, "no job j-99");
  assert.equal(r.messages().length, before);

  // A parked, a failed and an open job are cancelled at once too.
  const parked = r.task();
  r.queue.park(parked.id);
  const failed = failedTask(r);
  const open = r.todo();
  for (const id of [parked.id, failed, open.id]) assert.equal(r.queue.cancel(id).status, "cancelled", id);
});

test("25. the cascade: a cancelled parent takes its queued children, marks its leased ones, and leaves a done one", async (t) => {
  const r = rig(t);
  const parent = r.task();
  const waiting = r.task({ parentId: parent.id });
  const held = r.task({ parentId: parent.id });
  const finished = r.task({ parentId: parent.id });
  const grandchild = r.todo({ parentId: waiting.id, title: "A to-do under a child" });
  const great = r.task({ parentId: grandchild.id, title: "A task under the to-do" });
  const elsewhere = r.task({ title: "No parent" });
  r.queue.lease(held.id, "ann");
  r.queue.lease(finished.id, "ann");
  r.write(finished);
  await r.queue.complete(finished.id, r.report(finished));
  const before = r.messages().length;

  r.queue.cancel(parent.id);
  const state = (id: string): (string | boolean | null | undefined)[] => {
    const job = r.queue.get(id);
    return [job?.status, job?.cancelRequested];
  };
  assert.deepEqual(
    [parent, waiting, held, finished, grandchild, great, elsewhere].map((job) => state(job.id)),
    [
      ["cancelled", false],
      ["cancelled", false],
      ["leased", true],
      ["done", false],
      ["cancelled", false],
      ["cancelled", false],
      ["queued", false],
    ],
    "the children follow, and their own children with them; a done one and a job of another parent are left alone",
  );
  assert.deepEqual(r.messages().slice(before), [
    `${parent.id} cancelled by the operator`,
    `${waiting.id} cancelled by the operator`,
    `${held.id}: cancel asked while ann holds it`,
    `${grandchild.id} cancelled by the operator`,
    `${great.id} cancelled by the operator`,
  ]);
  // The leased child ends at its report, as its parent did.
  refusal(() => r.queue.fail(held.id, "my parent is gone"), 409, `${held.id} was cancelled by the operator while it ran`);
  assert.equal(r.queue.get(held.id)?.status, "cancelled");

  // The cascade runs when the parent becomes cancelled. For a parent a worker held, that is at its report.
  const s = rig(t);
  const leasedParent = s.task();
  const child = s.task({ parentId: leasedParent.id });
  s.queue.lease(leasedParent.id, "ann");
  s.queue.cancel(leasedParent.id);
  assert.equal(s.queue.get(child.id)?.status, "queued", "nothing follows a cancellation that is only asked for");
  s.write(leasedParent);
  await refused(() => s.queue.complete(leasedParent.id, s.report(leasedParent)), 409, `${leasedParent.id} was cancelled by the operator while it ran`);
  assert.equal(s.queue.get(child.id)?.status, "cancelled");

  // And at the end of its lease.
  const u = rig(t);
  const goneParent = u.task();
  const orphan = u.task({ parentId: goneParent.id });
  u.queue.lease(goneParent.id, "ann");
  u.queue.cancel(goneParent.id);
  u.world.clock.advance(30 * MINUTE);
  u.queue.expire();
  assert.deepEqual([u.queue.get(goneParent.id)?.status, u.queue.get(orphan.id)?.status], ["cancelled", "cancelled"]);
});

test("26. park: a queued job is parked and never leased; a leased job and a parked job are refused with their messages", async (t) => {
  const r = rig(t);
  const job = r.task();
  const parked = r.queue.park(job.id);
  assert.deepEqual([parked.status, parked.availableAt, parked.attempts, parked.doneAt], ["parked", null, 0, null]);
  assert.equal(r.messages().at(-1), `${job.id} parked by the operator`);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 1).map((one) => [one.kind, one.data, one.jobId]), [["job.parked", { job: job.id }, job.id]]);
  r.world.clock.advance(24 * 60 * MINUTE);
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null, "nothing leases a parked job, however long it waits");
  assert.equal(r.queue.expire(), 0);
  refusal(() => r.queue.lease(job.id, "ann"), 409, `${job.id} cannot be leased now: it is parked`);
  refusal(() => r.queue.park(job.id), 409, `${job.id} is parked: only a queued or failed job can be parked`);

  const done = r.task();
  r.queue.lease(done.id, "ann");
  r.write(done);
  await r.queue.complete(done.id, r.report(done));
  refusal(() => r.queue.park(done.id), 409, `${done.id} is done: only a queued or failed job can be parked`);

  const held = r.task();
  r.queue.lease(held.id, "ann");
  refusal(() => r.queue.park(held.id), 409, `${held.id} is with ann: wait for its report, or cancel it`);
  refusal(() => r.queue.park("j-99"), 404, "no job j-99");

  // Only the operator makes it ready (§6.2.10), and that is a retry.
  const ready = r.queue.retry(job.id);
  assert.deepEqual([ready.status, ready.availableAt, ready.attempts], ["queued", iso(r.world.clock.now()), 0]);
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, job.id);
});

test("27. retry: a failed job and a parked job are queued with attempts = 0 and availableAt = now; a job in a backoff is ready at once; a tick is refused with the message about its run", async (t) => {
  const r = rig(t);
  const failed = failedTask(r);
  assert.equal(r.queue.get(failed)?.status, "failed");
  const retried = r.queue.retry(failed);
  assert.deepEqual([retried.status, retried.attempts, retried.availableAt, retried.error, retried.doneAt, retried.maxAttempts], ["queued", 0, iso(r.world.clock.now()), null, null, 3]);
  assert.equal(r.messages().at(-1), `${failed} retried by the operator`);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 1).map((one) => [one.kind, one.data]), [["job.retried", { job: failed }]]);

  const parked = r.task();
  r.queue.park(parked.id);
  r.world.clock.advance(5 * MINUTE);
  assert.equal(r.queue.retry(parked.id).availableAt, iso(r.world.clock.now()));

  // A job in a backoff does not wait for it any more.
  const backoff = r.task();
  r.queue.lease(backoff.id, "ann");
  r.queue.fail(backoff.id, "not now");
  assert.equal(r.queue.get(backoff.id)?.availableAt, iso(r.world.clock.now() + MINUTE));
  const atOnce = r.queue.retry(backoff.id);
  assert.deepEqual([atOnce.availableAt, atOnce.attempts, atOnce.error], [iso(r.world.clock.now()), 0, null]);

  // A job that waits is started again too: its count begins at nothing, and it is ready from now.
  r.world.clock.advance(MINUTE);
  const waiting = r.task();
  assert.equal(r.queue.retry(waiting.id).availableAt, iso(r.world.clock.now()));

  // Every other job is refused with why.
  const open = r.todo();
  refusal(() => r.queue.retry(open.id), 409, `${open.id} is open: ${ONLY_RETRY}`);
  const gone = r.task();
  r.queue.cancel(gone.id);
  refusal(() => r.queue.retry(gone.id), 409, `${gone.id} is cancelled: ${ONLY_RETRY}`);
  const done = r.task();
  r.queue.lease(done.id, "ann");
  r.write(done);
  await r.queue.complete(done.id, r.report(done));
  refusal(() => r.queue.retry(done.id), 409, `${done.id} is done: ${ONLY_RETRY}`);
  const leased = r.task();
  r.queue.lease(leased.id, "ann");
  refusal(() => r.queue.retry(leased.id), 409, `${leased.id} is leased: ${ONLY_RETRY}`);
  refusal(() => r.queue.retry("j-99"), 404, "no job j-99");

  // A tick is its run's: never retried by itself.
  const tick = r.tick({ stage: "review" });
  refusal(() => r.queue.retry(tick.id), 409, `${tick.id} is a tick of run ${RUN}, which is running: a tick is never retried by itself`);
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'failed' WHERE id = ?", [RUN]);
  refusal(() => r.queue.retry(tick.id), 409, `${tick.id} is a tick of run ${RUN}, which is failed: retry the run with "foreman run retry ${RUN}"`);
});

test("28. openTodo: open, never leased; the same onceKey twice gives the first job back; finishTodo makes it done, and a second call is refused", (t) => {
  const r = rig(t);
  const todo = r.todo({ title: "Sign the contract", note: "asked for by the writer job j-1" });
  assert.deepEqual(todo, {
    id: "j-1",
    kind: "todo",
    status: "open",
    role: null,
    title: "Sign the contract",
    prompt: null,
    promptChars: null,
    task: ["Sign the contract"],
    writes: [],
    origin: "operator",
    parentId: null,
    runId: null,
    stage: null,
    onceKey: null,
    createdAt: iso(r.t0),
    availableAt: null,
    leaseUntil: null,
    leasedBy: null,
    attempts: 0,
    maxAttempts: 0,
    doneAt: null,
    result: null,
    error: null,
    note: "asked for by the writer job j-1",
    cancelRequested: false,
  });
  assert.deepEqual(
    recentEvents(r.world.ctx.ledger).map((one) => [one.kind, one.message, one.data, one.jobId, one.runId]),
    [["job.opened", "j-1 opened for the operator: Sign the contract (operator)", { job: "j-1" }, "j-1", null]],
  );
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null, "never leased");
  assert.equal(r.queue.expire(), 0);

  // Once for ever, whatever it became: the first one is given back and nothing is written.
  const key = `stage:${RUN}:release`;
  const gate = r.todo({ title: "Approve the brief", origin: "pipeline", note: `run ${RUN} waits at stage release`, onceKey: key });
  r.world.clock.advance(MINUTE);
  assert.deepEqual(r.queue.openTodo({ title: "Approve the brief", origin: "pipeline", onceKey: key }), gate);
  r.queue.finishTodo(gate.id);
  const after = r.queue.openTodo({ title: "Approve the brief", origin: "pipeline", onceKey: key });
  assert.deepEqual([after.id, after.status, after.createdAt], [gate.id, "done", iso(r.t0)]);
  // And from another process, by the unique index of the ledger.
  const other = createQueue(r.world.reopen());
  assert.equal(other.openTodo({ title: "Approve the brief", origin: "pipeline", onceKey: key }).id, gate.id);
  assert.deepEqual(r.kinds(), ["job.opened", "job.opened", "job.done"], "opened, opened, done: nothing else was written");

  // A key is a key: a task that holds one keeps a to-do from taking it.
  const kept = r.task({ onceKey: "one-job" });
  assert.equal(r.todo({ title: "Never opened", onceKey: "one-job" }).id, kept.id);

  // Done, with a note or without one: without, what was said of the to-do stays.
  r.world.clock.advance(MINUTE);
  const finished = r.queue.finishTodo(todo.id, "  Signed.  ");
  assert.deepEqual([finished.status, finished.doneAt, finished.note], ["done", iso(r.world.clock.now()), "Signed."]);
  assert.equal(r.messages().at(-1), `${todo.id} done: Sign the contract`);
  refusal(() => r.queue.finishTodo(todo.id), 409, `${todo.id} is done, not open`);
  const plain = r.todo({ title: "Call the bank", note: "the account is closed" });
  assert.equal(r.queue.finishTodo(plain.id).note, "the account is closed");
  const blank = r.todo({ title: "Read the news", note: "asked for by the writer job j-1" });
  assert.equal(r.queue.finishTodo(blank.id, "  ").note, "asked for by the writer job j-1");
  const cancelled = r.todo();
  r.queue.cancel(cancelled.id);
  refusal(() => r.queue.finishTodo(cancelled.id), 409, `${cancelled.id} is cancelled, not open`);
  const task = r.task();
  refusal(() => r.queue.finishTodo(task.id), 409, `${task.id} is queued, not open`);
  refusal(() => r.queue.finishTodo("j-99"), 404, "no job j-99");
  refusal(() => r.queue.openTodo({ title: "  ", origin: "operator" }), 400, "a job needs a title");
  assert.deepEqual(r.attempts(), [], "a to-do has no attempt, whatever was done to it");
});

test("29. cancelRunJobs: queued ticks are cancelled, leased ticks are marked, done ticks are untouched, and the number is right", async (t) => {
  const r = rig(t);
  const waiting = r.tick();
  const held = r.tick({ stage: "review" });
  const finished = r.tick({ stage: "notes" });
  const otherRun = r.tick({ runId: "r-2" });
  // A task is never a tick of a run, whatever row it was given.
  const task = r.task({ runId: RUN });
  r.queue.lease(held.id, "ann");
  r.queue.lease(finished.id, "ann");
  r.write(finished);
  await r.queue.complete(finished.id, r.report(finished));
  const before = r.messages().length;

  assert.equal(r.queue.cancelRunJobs(RUN), 2, "two were touched");
  const state = (id: string): (string | boolean | null | undefined)[] => {
    const job = r.queue.get(id);
    return [job?.status, job?.cancelRequested];
  };
  assert.deepEqual(
    [waiting, held, finished, otherRun, task].map((job) => state(job.id)),
    [["cancelled", false], ["leased", true], ["done", false], ["queued", false], ["queued", false]],
  );
  assert.deepEqual(r.messages().slice(before), [`${waiting.id} cancelled by the operator`, `${held.id}: cancel asked while ann holds it`]);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 2).reverse().map((one) => [one.kind, one.runId, one.jobId]), [
    ["job.cancelled", RUN, waiting.id],
    ["job.cancelled", RUN, held.id],
  ]);
  assert.equal(r.queue.cancelRunJobs(RUN), 0, "a second call finds nothing to touch");
  assert.equal(r.queue.cancelRunJobs("r-9"), 0, "nor does a run without a tick");
});

test("36. park on a queued tick and on a failed tick: refused with the message of §6.2.10", (t) => {
  const r = rig(t, { queue: { limits: () => ({ attempts: 1, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60] }) } });
  const waiting = r.tick();
  refusal(() => r.queue.park(waiting.id), 409, `${waiting.id} is a tick of run ${RUN}: cancel or retry the run`);
  const failed = r.tick({ stage: "review" });
  r.queue.lease(failed.id, "ann");
  assert.equal(r.queue.fail(failed.id, "not this time").status, "failed", "out of attempts at its first failure");
  refusal(() => r.queue.park(failed.id), 409, `${failed.id} is a tick of run ${RUN}: cancel or retry the run`);
  // A leased job is refused first, be it a tick or a task.
  const held = r.tick({ stage: "notes" });
  r.queue.lease(held.id, "ann");
  refusal(() => r.queue.park(held.id), 409, `${held.id} is with ann: wait for its report, or cancel it`);
  // A to-do is never parked: it gives the refusal of any other status.
  const open = r.todo();
  refusal(() => r.queue.park(open.id), 409, `${open.id} is open: only a queued or failed job can be parked`);
  assert.equal(r.messages().length, 7, "the refused calls wrote nothing");
});

test("37. openTodo with task keeps its lines; without task the title is its one line", (t) => {
  const r = rig(t);
  const lines = ["Read the brief.", "Approve it, or reject it with a note."];
  const withLines = r.todo({ title: "Approve the brief", task: lines });
  assert.deepEqual(withLines.task, lines);
  assert.equal(rowOf(r.world, "jobs", "id = ?", [withLines.id])?.task, JSON.stringify(lines));
  assert.deepEqual(r.todo({ title: "Sign the contract" }).task, ["Sign the contract"]);
  assert.deepEqual(r.todo({ title: "Call the bank", task: [] }).task, ["Call the bank"], "an empty list of lines is no lines");
  // The title is cut as any title is, before it becomes the one line.
  const long = r.todo({ title: `  ${"t".repeat(250)}  ` });
  assert.deepEqual([long.title, long.task], ["t".repeat(200), ["t".repeat(200)]]);
});
