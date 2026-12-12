// What health says of the queue and of the workers (§6.20): the job that waits for a worker nobody
// sends, the lease that ran out and nobody ended, the lease a worker lost, a to-do that is open. And
// what health writes, which is nothing: a look changes no row.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso, loadCompany, query } from "../../src/core/index.ts";
import type { HealthInput } from "../../src/health/index.ts";
import { DEFAULT_QUEUE_LIMITS } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { codes, findingOf, IDLE, lostLease, MINUTE, noFinding, rig, SECOND } from "./helpers/rig.ts";

const WORKER = "Start a worker: foreman worker --as <your worker name>";

test("1. an empty company and an empty queue: status is ok and there are no findings", (t) => {
  const r = rig(t);
  assert.deepEqual(r.assess(), {
    status: "ok",
    findings: [],
    transport: null,
    transports: [],
    queue: { ready: 0, leased: 0, parked: 0, oldestReady: null },
    workers: { known: 0, lastVisitAt: null },
    runs: { queued: 0, running: 0, waiting: 0 },
    timers: { due: 0, errored: 0 },
  });

  // The same with the config files read through readers, and nothing wrong in them: company.json by foundation itself.
  const s = rig(t, { world: { company: { name: "Test desk" } } });
  const configs: HealthInput["configs"] = [
    { file: "company/config/company.json", read: (ctx) => void loadCompany(ctx.root) },
    { file: "company/config/roles.json", read: () => undefined },
    { file: "company/config/pipeline.json", read: () => undefined },
    { file: "company/config/transports.json", read: () => undefined },
  ];
  const health = s.assess({ configs });
  assert.deepEqual([health.status, health.findings, health.transport, health.queue.oldestReady], ["ok", [], null, null]);
});

test("2. a ready job that waited half of idleMinutes: worker.overdue, a warning, with the minutes in its message", (t) => {
  const r = rig(t);
  const job = r.task();
  const half = (IDLE / 2) * MINUTE;
  r.world.clock.advance(half - 1);
  assert.deepEqual(r.assess().findings, [], "one moment before half of the limit: nothing");
  r.world.clock.advance(1);
  const health = r.assess();
  assert.equal(health.status, "warning");
  assert.deepEqual(codes(health), ["worker.overdue"]);
  assert.deepEqual(findingOf(health, "worker.overdue"), {
    code: "worker.overdue",
    severity: "warning",
    message: `The oldest ready job ${job.id} has waited 15 min; the last worker visit was never.`,
    fix: WORKER,
  });
  assert.deepEqual(health.queue, { ready: 1, leased: 0, parked: 0, oldestReady: { id: job.id, title: job.title, waitedMinutes: 15 } });
  assert.deepEqual(health.workers, { known: 0, lastVisitAt: null });

  // A worker came three minutes ago, and took nothing: said so.
  r.visit("ann", r.world.clock.now() - 3 * MINUTE);
  const visited = r.assess();
  assert.equal(findingOf(visited, "worker.overdue").message, `The oldest ready job ${job.id} has waited 15 min; the last worker visit was 3 min ago.`);
  assert.deepEqual(visited.workers, { known: 1, lastVisitAt: iso(r.t0 + half - 3 * MINUTE) });

  // The command is the company's own: none is written in the kernel.
  const c = rig(t, { world: { company: { cli: "node fm.js", commands: { worker: "node fm.js work --name {worker}" } } } });
  c.task();
  c.world.clock.advance(half);
  assert.equal(findingOf(c.assess(), "worker.overdue").fix, "Start a worker: node fm.js work --name <your worker name>");
});

test("only a job that is ready now is the oldest ready job: one still in a backoff, one parked, one with a worker and a to-do are not", (t) => {
  // A backoff of an hour, so that the job that failed stays out of the ready ones for the whole test.
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, backoffMinutes: [60] }) } });
  const ready = r.task();
  const backoff = r.task();
  r.queue.lease(backoff.id, "ann");
  r.queue.fail(backoff.id, "not now");
  const held = r.task();
  r.queue.lease(held.id, "ben");
  const parked = r.task();
  r.queue.park(parked.id);
  r.todo();
  r.world.clock.advance((IDLE / 2) * MINUTE);
  const health = r.assess();
  assert.deepEqual(health.queue, { ready: 1, leased: 1, parked: 1, oldestReady: { id: ready.id, title: ready.title, waitedMinutes: 15 } });
  assert.deepEqual(codes(health), ["worker.overdue", "todo.open"]);

  // A wait counts from when a job became ready, and not from when it was queued: the one that failed becomes ready an hour after it was queued.
  r.world.clock.advance(45 * MINUTE);
  r.queue.cancel(ready.id);
  const after = r.assess();
  assert.deepEqual([after.queue.ready, after.queue.oldestReady], [1, { id: backoff.id, title: backoff.title, waitedMinutes: 0 }]);
  noFinding(after, "worker.absent");
  noFinding(after, "worker.overdue");
});

test("3. a ready job that waited idleMinutes with no visit since: worker.absent, a problem, with the command to run in its fix", (t) => {
  const r = rig(t);
  const job = r.task({ title: "Write the notes" });
  r.world.clock.advance(IDLE * MINUTE - 1);
  assert.deepEqual(codes(r.assess()), ["worker.overdue"], "one moment before the limit: the warning alone");
  r.world.clock.advance(1);
  const health = r.assess();
  assert.equal(health.status, "problem");
  assert.deepEqual(codes(health), ["worker.absent", "worker.overdue"], "the problem, and of the same job the warning");
  assert.deepEqual(findingOf(health, "worker.absent"), {
    code: "worker.absent",
    severity: "problem",
    message: `No worker has come for 30 min: ${job.id} (Write the notes) has waited since ${iso(r.t0)}.`,
    fix: WORKER,
  });

  // The limit is the setting: a smaller one is crossed sooner, a greater one not yet.
  r.world.clock.set(r.t0 + 10 * MINUTE);
  assert.equal(findingOf(r.assess({ idleMinutes: 5 }), "worker.absent").message, `No worker has come for 10 min: ${job.id} (Write the notes) has waited since ${iso(r.t0)}.`);
  noFinding(r.assess({ idleMinutes: 60 }), "worker.absent");
});

test("4. the same with a visit after the job became ready: no worker.absent", (t) => {
  const r = rig(t);
  const job = r.task();
  r.world.clock.advance(10 * MINUTE);
  r.visit("ann");
  r.world.clock.advance(40 * MINUTE);
  const health = r.assess();
  noFinding(health, "worker.absent");
  assert.deepEqual(codes(health), ["worker.overdue"], "it waited all the same: the warning stays, and says when a worker came last");
  assert.equal(findingOf(health, "worker.overdue").message, `The oldest ready job ${job.id} has waited 50 min; the last worker visit was 40 min ago.`);

  // A visit at the very moment the job became ready counts as made since it.
  const edge = rig(t);
  edge.task();
  edge.visit("ann", edge.t0);
  edge.world.clock.advance(IDLE * MINUTE);
  noFinding(edge.assess(), "worker.absent");

  // A visit from before the job became ready is no visit since: a worker took the job, could not do it, and nobody came for its next attempt.
  const later = rig(t);
  const again = later.task();
  later.visit("ann", later.t0);
  later.queue.lease(again.id, "ann");
  later.queue.fail(again.id, "the file is locked");
  later.world.clock.advance(MINUTE + IDLE * MINUTE);
  assert.equal(findingOf(later.assess(), "worker.absent").message, `No worker has come for 30 min: ${again.id} (${again.title}) has waited since ${iso(later.t0 + MINUTE)}.`);
});

test("the job named is the one the queue itself picks as the oldest ready, to a tie on every moment", (t) => {
  const r = rig(t);
  // Ten jobs of one moment, j-1 to j-10. All but two are cancelled: j-2 and j-10 tie on every moment, and differ only as an id is read.
  const jobs: Job[] = [];
  for (let index = 0; index < 10; index += 1) jobs.push(r.task());
  assert.deepEqual(jobs.map((job) => job.id), ["j-1", "j-2", "j-3", "j-4", "j-5", "j-6", "j-7", "j-8", "j-9", "j-10"]);
  for (const job of jobs) if (job.id !== "j-2" && job.id !== "j-10") r.queue.cancel(job.id);
  r.world.clock.advance(IDLE * MINUTE);
  assert.equal(r.queue.oldestReady()?.id, "j-2");
  const health = r.assess();
  assert.deepEqual(health.queue.oldestReady, { id: "j-2", title: "Job 2", waitedMinutes: 30 });
  assert.equal(findingOf(health, "worker.absent").message, "No worker has come for 30 min: j-2 (Job 2) has waited since 2026-01-15T09:00:00.000Z.");
});

test("6. a leased job whose lease ran out a minute ago: job.stuck", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(30 * MINUTE + 59_999);
  noFinding(r.assess(), "job.stuck");
  r.world.clock.advance(1);
  noFinding(r.assess(), "job.stuck");
  r.world.clock.advance(1);
  const health = r.assess();
  assert.equal(health.status, "problem");
  assert.deepEqual(codes(health), ["job.stuck"]);
  assert.deepEqual(findingOf(health, "job.stuck"), {
    code: "job.stuck",
    severity: "problem",
    message: `${job.id} is with ann but its lease ran out at ${iso(r.t0 + 30 * MINUTE)}: nothing sweeps the queue.`,
    fix: "Start the server: foreman start",
  });
  assert.deepEqual([health.queue.ready, health.queue.leased], [0, 1]);

  // A lease the sweep ends is no longer stuck.
  r.queue.expire();
  noFinding(r.assess(), "job.stuck");
});

test("of several jobs nobody sweeps, the one whose lease ran out first is named", (t) => {
  // Every lease ends what ran out first, so the two are taken at one moment: the second with a shorter lease.
  let minutes = 30;
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, leaseMinutes: minutes }) } });
  const first = r.task();
  r.queue.lease(first.id, "ann");
  minutes = 20;
  const second = r.task();
  r.queue.lease(second.id, "ben");
  r.world.clock.advance(31 * MINUTE);
  const health = r.assess();
  assert.deepEqual(codes(health), ["job.stuck"]);
  assert.equal(findingOf(health, "job.stuck").message, `${second.id} is with ben but its lease ran out at ${iso(r.t0 + 20 * MINUTE)}: nothing sweeps the queue.`);
  assert.deepEqual(
    [r.queue.get(first.id)?.status, r.queue.get(second.id)?.status],
    ["leased", "leased"],
    "both are still with their workers: health ends nothing",
  );
});

test("15. three open to-dos: todo.open with the count and the oldest", (t) => {
  const r = rig(t);
  r.todo({ title: "First" });
  r.world.clock.advance(MINUTE);
  r.todo({ title: "Second" });
  r.world.clock.advance(MINUTE);
  const third = r.todo({ title: "Third" });
  const health = r.assess();
  assert.deepEqual(findingOf(health, "todo.open"), {
    code: "todo.open",
    severity: "info",
    message: `3 to-do(s) wait for you; the oldest since ${iso(r.t0)}.`,
    fix: "Open the page, or: foreman job list --kind todo",
  });
  assert.equal(health.status, "ok", "an information alone is no warning");
  r.queue.finishTodo(third.id);
  assert.equal(findingOf(r.assess(), "todo.open").message, `2 to-do(s) wait for you; the oldest since ${iso(r.t0)}.`);
  for (const open of r.queue.list({ kind: "todo", status: "open" })) r.queue.cancel(open.id);
  assert.equal(r.todos().length, 3, "the three are still there: two cancelled and one done");
  noFinding(r.assess(), "todo.open");
});

test("21. an attempt that ended lease-expired in the last hour: job.lease-lost; one older: nothing", (t) => {
  const r = rig(t);
  const { job } = lostLease(r);
  const health = r.assess();
  assert.deepEqual(findingOf(health, "job.lease-lost"), {
    code: "job.lease-lost",
    severity: "warning",
    message: `${job.id} (${job.title}) lost its lease: ann took it and did not report in 30 min.`,
    fix: "Read the job in the drawer: ann may have died.",
  });
  // An hour after it ended, to the moment: still in the last hour. One moment more: history.
  r.world.clock.advance(60 * MINUTE - SECOND);
  findingOf(r.assess(), "job.lease-lost");
  r.world.clock.advance(1);
  noFinding(r.assess(), "job.lease-lost");

  // The minutes are those of the lease the worker was given.
  const s = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, leaseMinutes: 5 }) } });
  const { job: short } = lostLease(s, "ben");
  assert.equal(findingOf(s.assess(), "job.lease-lost").message, `${short.id} (${short.title}) lost its lease: ben took it and did not report in 5 min.`);
  assert.equal(findingOf(s.assess(), "job.lease-lost").fix, "Read the job in the drawer: ben may have died.");
});

test("an attempt a worker ended with a report of failure, and one that runs, are no lost lease", (t) => {
  const r = rig(t);
  const given = r.task();
  r.queue.lease(given.id, "ann");
  r.queue.fail(given.id, "gave up");
  const running = r.task();
  r.queue.lease(running.id, "ben");
  assert.deepEqual(
    r.attempts().map((row) => [row.worker, row.outcome]),
    [["ann", "failed"], ["ben", "running"]],
  );
  noFinding(r.assess(), "job.lease-lost");
});

test("a look at health writes nothing: no lease is ended, no to-do is opened, and the log stays as it was", (t) => {
  const r = rig(t);
  const stuck = r.task();
  r.queue.lease(stuck.id, "ann");
  r.task();
  r.run("r-1", { owner: null });
  r.world.clock.advance(31 * MINUTE + SECOND);
  const rows = (table: string) => query(r.world.ctx.ledger, `SELECT * FROM ${table} ORDER BY rowid`);
  const before = { jobs: rows("jobs"), attempts: rows("job_attempts"), runs: rows("runs"), events: r.events() };
  const health = r.assess();
  assert.deepEqual(codes(health), ["worker.absent", "job.stuck", "run.ownerless", "worker.overdue"]);
  assert.deepEqual({ jobs: rows("jobs"), attempts: rows("job_attempts"), runs: rows("runs"), events: r.events() }, before);
  assert.equal(r.queue.get(stuck.id)?.status, "leased", "the lease that ran out is with its worker still: only the sweep ends it");
  assert.deepEqual(r.todos(), []);
});

test("a row a hand made wrong is shown as it is, and nothing crashes", (t) => {
  const r = rig(t);
  const job = r.task();
  // Sorts before every moment of the ledger, so the job is ready as far as text goes, and is no moment anybody can read.
  execute(r.world.ctx.ledger, "UPDATE jobs SET availableAt = ? WHERE id = ?", ["1 o'clock", job.id]);
  r.visit("ann");
  execute(r.world.ctx.ledger, "UPDATE workers SET lastVisitAt = ?", ["yesterday"]);
  const health = r.assess();
  assert.deepEqual([health.status, health.queue, health.workers], [
    "ok",
    { ready: 1, leased: 0, parked: 0, oldestReady: { id: job.id, title: job.title, waitedMinutes: 0 } },
    { known: 1, lastVisitAt: "yesterday" },
  ]);
});
