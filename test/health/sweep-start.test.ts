// `start` (§6.20): a sweep at once, then one every so often, until what it returns is called. The clock
// is the fake one and a test moves it; only the sweeps themselves are a real interval, short.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError } from "../../src/core/index.ts";
import { createHealthSweep } from "../../src/health/index.ts";
import type { Queue } from "../../src/jobs/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { IDLE, MINUTE, quiet, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** A queue that counts its sweeps: each one asks it first to end the leases that ran out. */
function counting(r: Rig): { queue: Queue; sweeps: () => number } {
  let sweeps = 0;
  const queue: Queue = {
    ...r.queue,
    expire: () => {
      sweeps += 1;
      return r.queue.expire();
    },
  };
  return { queue, sweeps: () => sweeps };
}

/** Leases a job of the rig at once, and moves the clock past its lease: only a sweep ends it now. */
function ranOut(r: Rig, worker = "ann"): void {
  const job = r.task();
  r.queue.lease(job.id, worker);
  r.world.clock.advance(31 * MINUTE);
  assert.equal(r.queue.get(job.id)?.status, "leased");
}

test("start sweeps at once, then on the interval; what it returns stops it", async (t) => {
  const r = rig(t);
  r.task();
  r.world.clock.advance(IDLE * MINUTE);
  const counted = counting(r);
  const stop = createHealthSweep(r.world.ctx, counted.queue, { idleMinutes: () => IDLE }).start(20);
  t.after(stop);
  assert.deepEqual([counted.sweeps(), r.todos().length], [1, 1], "swept at once, before start returned: the to-do is there");

  // The clock goes on while the sweeps run: a lease that runs out is ended by the next sweep.
  ranOut(r);
  await until(() => r.queue.list({ status: "leased" }).length === 0, "the sweep that ends the lease");
  const sweeps = counted.sweeps();
  assert.ok(sweeps > 1, "the interval swept again");

  // Stopped: a lease that runs out stays with its worker, however long the test waits.
  stop();
  ranOut(r, "ben");
  await sleep(80);
  assert.deepEqual([counted.sweeps(), r.queue.list({ status: "leased" }).length], [sweeps, 1]);

  // What start returns can be called again, and does nothing.
  stop();
  await sleep(40);
  assert.equal(counted.sweeps(), sweeps);
});

test("a sweep that throws is said and goes on: what it left is done by the next", async (t) => {
  const lines = quiet(t);
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(31 * MINUTE);
  let sweeps = 0;
  const queue: Queue = {
    ...r.queue,
    expire: () => {
      sweeps += 1;
      // The first sweep cannot read the ledger, as when another process holds its lock for too long.
      if (sweeps === 1) throw new Error("the ledger file is held by another process");
      return r.queue.expire();
    },
  };
  const stop = createHealthSweep(r.world.ctx, queue, { idleMinutes: () => IDLE }).start(20);
  t.after(stop);
  assert.deepEqual(lines, ["health: a sweep failed (the ledger file is held by another process): the next sweep looks again"]);
  assert.equal(r.queue.get(job.id)?.status, "leased", "the first sweep ended nothing");
  await until(() => r.queue.get(job.id)?.status === "queued", "the next sweep ends the lease");
  assert.equal(lines.length, 1);
  stop();
});

test("a limit that cannot be read keeps the sweep from ending no lease: the leases come first, and the to-do waits", async (t) => {
  const lines = quiet(t);
  const r = rig(t);
  const waiting = r.task();
  r.queue.lease(waiting.id, "ann");
  r.queue.fail(waiting.id, "not now");
  const held = r.task();
  r.queue.lease(held.id, "ben");
  r.world.clock.advance(31 * MINUTE);
  // The job that failed is ready again, and nobody came for it for half an hour; the stored setting is wrong (§6.23).
  const idleMinutes = (): number => {
    throw new ConfigError("the stored setting worker.idleMinutes is 0: must be a whole number from 1 to 1440");
  };
  const stop = createHealthSweep(r.world.ctx, r.queue, { idleMinutes: idleMinutes }).start(20);
  t.after(stop);
  assert.equal(r.queue.get(held.id)?.status, "queued", "the lease that ran out was ended all the same");
  assert.deepEqual(lines, ["health: a sweep failed (the stored setting worker.idleMinutes is 0: must be a whole number from 1 to 1440): the next sweep looks again"]);
  await sleep(80);
  assert.deepEqual(r.todos(), [], "and no to-do was opened on a limit nobody knows");
  stop();
});

test("a sweep of no length is a sweep half a minute away, and two starts are two sweeps", async (t) => {
  const r = rig(t);
  for (const length of [undefined, 0, -5, Number.NaN]) {
    const counted = counting(r);
    const stop = createHealthSweep(r.world.ctx, counted.queue, { idleMinutes: () => IDLE }).start(length);
    t.after(stop);
    await sleep(120);
    assert.equal(counted.sweeps(), 1, `start(${String(length)}): swept once, at once`);
    stop();
  }
  const one = counting(r);
  const two = counting(r);
  const stopOne = createHealthSweep(r.world.ctx, one.queue, { idleMinutes: () => IDLE }).start(20);
  const stopTwo = createHealthSweep(r.world.ctx, two.queue, { idleMinutes: () => IDLE }).start(20);
  t.after(stopOne);
  t.after(stopTwo);
  await until(() => one.sweeps() >= 3 && two.sweeps() >= 3, "both sets of sweeps to run");
  stopOne();
  const left = one.sweeps();
  await until(() => two.sweeps() >= left + 2, "the second set to go on");
  assert.equal(one.sweeps(), left, "the first set alone was stopped");
  stopTwo();
});
