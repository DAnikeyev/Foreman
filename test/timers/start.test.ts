// `start` (§6.4.3): a look at once, then one every so often, until what it returns is called. The
// clock is the fake one and a test moves it; only the looks themselves are a real interval, short.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TIMER_LOOK_MS } from "../../src/timers/index.ts";
import { iso } from "../../src/core/index.ts";
import { runNode, sleep, until } from "../core/helpers/world.ts";
import { LOOKER } from "./helpers/proc.ts";
import { MINUTE, T0, quiet, rig, said, world } from "./helpers/harness.ts";

test("start fires what is due at once, then on the interval; what it returns stops it", async (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, { kind: "interval", everyMinutes: 15 });
  timers.set("sweep", { enabled: true });
  w.clock.advance(15 * MINUTE);
  const stop = timers.start(20);
  t.after(stop);
  assert.deepEqual(calls.map((call) => call.clock()), [w.clock.now()], "due now: fired at once, before start returned");
  // The clock goes on while the looks run: a moment that comes is taken by a look.
  w.clock.advance(15 * MINUTE);
  await until(() => calls.length === 2, "the look that takes the second moment");
  stop();
  w.clock.advance(15 * MINUTE);
  await sleep(80);
  assert.equal(calls.length, 2, "stopped: no look takes the third moment");
  assert.deepEqual(said(w.ctx, "timer.fired"), ["sweep fired: call 1", "sweep fired: call 2"]);
});

test("a look that throws is said and goes on: what is due waits for the next look", async (t) => {
  const lines = quiet(t);
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, { kind: "interval", everyMinutes: 15 });
  timers.set("sweep", { enabled: true });
  w.clock.advance(15 * MINUTE);
  // The first look cannot read the ledger, as when another process holds its lock for too long.
  const real = timers.check.bind(timers);
  let looks = 0;
  timers.check = () => {
    looks += 1;
    if (looks === 1) throw new Error("the ledger file is held by another process");
    return real();
  };
  const stop = timers.start(20);
  t.after(stop);
  assert.deepEqual(lines, ["timers: a look failed (the ledger file is held by another process): what is due waits for the next look"]);
  assert.equal(calls.length, 0);
  await until(() => calls.length === 1, "the next look takes the moment");
  stop();
  assert.equal(lines.length, 1);
  assert.deepEqual(timers.get("sweep")?.lastFiredKey, iso(T0 + 15 * MINUTE));
});

test("a look of no length is the default look, twenty seconds", async (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, { kind: "interval", everyMinutes: 15 });
  timers.set("sweep", { enabled: true });
  assert.equal(DEFAULT_TIMER_LOOK_MS, 20_000);
  w.clock.advance(15 * MINUTE);
  const stop = timers.start(0);
  t.after(stop);
  w.clock.advance(15 * MINUTE);
  await sleep(100);
  assert.equal(calls.length, 1, "only the look at once: the next is twenty seconds away, and it is not a look without end");
  stop();
});

test("a process that began the looks and ended without stopping them ends by itself", async (t) => {
  const w = world(t);
  // A look a minute away: a process held by it would outlive the wait of the helper, and be stopped.
  const exit = await runNode([LOOKER, w.root, "60000"], { cwd: w.root, timeoutMs: 15_000 });
  assert.deepEqual([exit.code, exit.out, exit.err], [0, "", ""], "the looks never hold a process up");
});
