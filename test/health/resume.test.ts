// What the sweep and health find after a restart: everything they need is in the ledger and in no
// process. The to-do for a job nobody comes for is once for a job, for ever (D42); what ran out while
// nothing ran is ended at the first sweep after a start; and health reads a ledger no server swept.
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeCtx, iso, recentEvents } from "../../src/core/index.ts";
import type { Ctx } from "../../src/core/index.ts";
import { assessHealth, createHealthSweep } from "../../src/health/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Queue } from "../../src/jobs/index.ts";
import { codes, findingOf, IDLE, MINUTE, noFinding, rig, SECOND } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const limit = (): number => IDLE;

/** A sweep on a context the test opens again on the same ledger: what a process that started later has. */
function sweepAfterRestart(r: Rig): { ctx: Ctx; queue: Queue; opened: number } {
  const ctx = r.world.reopen();
  const queue = createQueue(ctx);
  return { ctx, queue, opened: recentEvents(ctx.ledger, 500).filter((one) => one.kind === "job.opened").length };
}

test("the to-do of a job nobody comes for is once for a job, for ever: a new process on the same ledger finds it and opens nothing", (t) => {
  const r = rig(t);
  const job = r.task();
  r.world.clock.advance(IDLE * MINUTE);
  const opened = createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit }).sweep();
  assert.ok(opened !== undefined);

  // The process ends, and its ledger with it. Hours pass, and nobody comes. Another starts on the same file.
  closeCtx(r.world.ctx);
  r.world.clock.advance(3 * 60 * MINUTE);
  const after = sweepAfterRestart(r);
  const again = createHealthSweep(after.ctx, after.queue, { idleMinutes: limit }).sweep();
  assert.deepEqual([again?.id, again?.createdAt, again?.status, after.opened], [opened.id, opened.createdAt, "open", 1]);
  assert.equal(after.queue.list({ kind: "todo" }).length, 1);
});

test("a to-do the operator ended, or cancelled, is not opened again by a process that starts later", (t) => {
  for (const end of ["done", "cancelled"] as const) {
    const r = rig(t);
    const job = r.task();
    r.world.clock.advance(IDLE * MINUTE);
    const opened = createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit }).sweep();
    assert.ok(opened !== undefined);
    if (end === "done") r.queue.finishTodo(opened.id, "a worker was started");
    else r.queue.cancel(opened.id);

    closeCtx(r.world.ctx);
    r.world.clock.advance(60 * MINUTE);
    const after = sweepAfterRestart(r);
    const again = createHealthSweep(after.ctx, after.queue, { idleMinutes: limit }).sweep();
    assert.deepEqual([again?.id, again?.status, after.opened, after.queue.list({ kind: "todo" }).length], [opened.id, end, 1, 1], end);
    // However long nobody comes, and however often a server restarts.
    r.world.clock.advance(60 * MINUTE);
    assert.equal(createHealthSweep(after.ctx, after.queue, { idleMinutes: limit }).sweep()?.status, end);
    assert.equal(after.queue.list({ kind: "todo" }).length, 1);
  }
});

test("what ran out while nothing ran is ended at the first sweep after a start, each at the moment of its lease; and the to-do that was due is opened then", (t) => {
  const r = rig(t);
  const waiting = r.task();
  const one = r.task();
  const two = r.task();
  r.queue.lease(one.id, "ann");
  r.queue.lease(two.id, "ben");
  // The server stops here: no sweep runs for three hours.
  r.world.clock.advance(3 * 60 * MINUTE);
  const now = r.world.clock.now();
  const before = r.assess();
  assert.deepEqual(codes(before), ["worker.absent", "job.stuck", "worker.overdue"], "health says the leases are stuck: nothing sweeps");

  const opened = createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit }).sweep();
  for (const job of [one, two]) {
    const after = r.queue.get(job.id);
    assert.deepEqual([after?.status, after?.attempts, after?.availableAt, after?.error], ["queued", 1, iso(now + MINUTE), "after 1 attempt: the lease ran out"]);
  }
  // Each attempt ended when its lease ran out, and not when the sweep noticed (§6.2.7).
  assert.deepEqual(
    r.attempts().map((row) => [row.worker, row.outcome, row.startedAt, row.endedAt, row.wallMs]),
    [
      ["ann", "lease-expired", iso(r.t0), iso(r.t0 + 30 * MINUTE), 30 * MINUTE],
      ["ben", "lease-expired", iso(r.t0), iso(r.t0 + 30 * MINUTE), 30 * MINUTE],
    ],
  );
  assert.equal(opened?.parentId, waiting.id);
  const after = r.assess();
  noFinding(after, "job.stuck");
  noFinding(after, "job.lease-lost");
  assert.deepEqual(codes(after), ["worker.absent", "worker.overdue", "todo.open"]);
});

test("a lease that ran out while no server ran is stuck for health, and is no longer once a sweep ended it", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(31 * MINUTE + SECOND);
  assert.equal(findingOf(r.assess(), "job.stuck").message, `${job.id} is with ann but its lease ran out at ${iso(r.t0 + 30 * MINUTE)}: nothing sweeps the queue.`);
  assert.equal(createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit }).sweep(), undefined, "the job that came back is not ready yet: nothing is looked for");
  const health = r.assess();
  noFinding(health, "job.stuck");
  // The attempt ended now, a minute after its lease ran out: a lease lost within the hour.
  assert.equal(findingOf(health, "job.lease-lost").message, `${job.id} (${job.title}) lost its lease: ann took it and did not report in 30 min.`);
});

test("two sweeps on one ledger in one process, as two servers would be, open one to-do", (t) => {
  const r = rig(t);
  r.task();
  r.world.clock.advance(IDLE * MINUTE);
  const other = sweepAfterRestart(r);
  const here = createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit });
  const there = createHealthSweep(other.ctx, other.queue, { idleMinutes: limit });
  const opened: (string | undefined)[] = [];
  for (let round = 0; round < 6; round += 1) {
    opened.push((round % 2 === 0 ? here : there).sweep()?.id);
    r.world.clock.advance(MINUTE);
  }
  assert.equal(new Set(opened).size, 1, "one to-do, whoever swept");
  assert.equal(r.todos().length, 1);
  assert.equal(recentEvents(r.world.ctx.ledger, 500).filter((one) => one.kind === "job.opened").length, 1);
});

test("health is the same reading in a process that starts later: nothing of it is kept in the one that made the to-do", (t) => {
  const r = rig(t);
  const job = r.task();
  r.world.clock.advance(IDLE * MINUTE);
  createHealthSweep(r.world.ctx, r.queue, { idleMinutes: limit }).sweep();
  const here = r.assess();
  closeCtx(r.world.ctx);
  const after = sweepAfterRestart(r);
  const later = assessHealth(after.ctx, r.input());
  assert.deepEqual([later.status, later.findings, later.queue, later.workers], [here.status, here.findings, here.queue, here.workers]);
  assert.ok(codes(later).includes("worker.absent") && codes(later).includes("todo.open"));
  assert.equal(after.queue.get(job.id)?.status, "queued");
});
