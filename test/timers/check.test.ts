// The never-twice rule across looks, restarts, downtimes and clock changes (§6.4.3 to §6.4.5): a
// due moment fires once. What becomes of an action that fails is in action.test.ts; what a check
// takes, and in what order, in due.test.ts; the one moment of a one-shot in oneshot.test.ts; two
// processes and a crash in processes.test.ts; the local times of a day the machine's zone moves in
// local-time.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeCtx, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import type { Timers } from "../../src/timers/index.ts";
import { DAILY, HOUR, MINUTE, QUARTER, T0, counting, eventsOf, local, rig, rowOf, said, world } from "./helpers/harness.ts";

/** The next moment of `sweep`, for the tests that read it many times. */
const nextOf = (timers: Timers, id = "sweep"): string | null => rowOf(timers, id).nextRunAt;

test("check with nothing due fires nothing", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, DAILY);
  assert.deepEqual(timers.check(), [], "off: never due");
  timers.set("sweep", { enabled: true });
  w.clock.set(local(2026, 0, 15, 8, 59, 59, 999));
  assert.deepEqual(timers.check(), [], "one moment before");
  assert.deepEqual(calls, []);
  assert.deepEqual(said(w.ctx, "timer.fired"), []);
});

test("a due timer fires once, and a second check at the same moment fires nothing", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, QUARTER);
  timers.set("sweep", { enabled: true });
  const due = T0 + 15 * MINUTE;
  w.clock.set(due);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(due), result: { note: "call 1" } }], "at the moment itself");
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 1);
  const row = rowOf(timers, "sweep");
  assert.deepEqual(
    [row.enabled, row.nextRunAt, row.lastFiredAt, row.lastFiredKey, row.lastError, row.updatedAt],
    [true, iso(due + 15 * MINUTE), iso(due), iso(due), null, iso(due)],
  );
  assert.deepEqual(said(w.ctx, "timer.fired"), ["sweep fired: call 1"]);
  assert.deepEqual(eventsOf(w.ctx, "timer.fired").map((event) => [event.at, event.data]), [[iso(due), { timer: "sweep" }]]);
});

test("never twice across a restart: a second Timers on the same ledger does not fire the moment again", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const first = rig(w.ctx, DAILY);
  first.timers.set("sweep", { enabled: true });
  w.clock.set(local(2026, 0, 15, 9, 0, 30));
  assert.equal(first.timers.check().length, 1);
  // The process ends, and its ledger with it. Another starts on the same file, at the same moment.
  closeCtx(w.ctx);
  const fired: string[] = [];
  const second = createTimers(w.reopen());
  second.register(counting("sweep", DAILY, fired));
  assert.deepEqual(second.check(), []);
  w.clock.set(local(2026, 0, 15, 9, 0, 31));
  assert.deepEqual(second.check(), []);
  assert.deepEqual(fired, []);
  const row = rowOf(second, "sweep");
  assert.deepEqual([row.lastFiredKey, row.nextRunAt], [iso(local(2026, 0, 15, 9)), iso(local(2026, 0, 16, 9))], "the record of the first process is the second's");
});

test("a moment that passed while nothing ran fires once, at the first look after the start", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const before = rig(w.ctx, DAILY);
  before.timers.set("sweep", { enabled: true });
  closeCtx(w.ctx);
  // Two hours went by while nothing ran.
  w.clock.set(local(2026, 0, 15, 11));
  const fired: string[] = [];
  const after = createTimers(w.reopen());
  after.register(counting("sweep", DAILY, fired));
  const stop = after.start(60 * MINUTE);
  t.after(stop);
  assert.deepEqual(fired, ["sweep"], "fired at once by start, before its next look");
  assert.deepEqual(after.check(), []);
});

test("three days down: a daily timer fires once, and its next moment is after now", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, DAILY);
  timers.set("sweep", { enabled: true });
  const missed = local(2026, 0, 15, 9);
  const now = local(2026, 0, 18, 10);
  w.clock.set(now);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(missed), result: { note: "call 1" } }], "one firing, for the last moment missed");
  assert.equal(calls.length, 1, "not one for each of the four moments that passed: never a burst");
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.nextRunAt, row.lastFiredAt, row.lastFiredKey], [iso(local(2026, 0, 19, 9)), iso(now), iso(missed)], "the next counts from now");
  assert.deepEqual(timers.check(), []);
});

test("no drift: an interval of 60 min checked 20 min late keeps the next moment at due plus 60 min", (t) => {
  const w = world(t);
  w.clock.set(local(2026, 0, 15, 9));
  const { timers } = rig(w.ctx, { kind: "interval", everyMinutes: 60 });
  timers.set("sweep", { enabled: true });
  const due = local(2026, 0, 15, 10);
  w.clock.set(due + 20 * MINUTE);
  assert.equal(timers.check().length, 1);
  assert.equal(nextOf(timers), iso(due + HOUR));
  // So it keeps its hours: late again at five past eleven, the next is at twelve.
  w.clock.set(local(2026, 0, 15, 11, 5));
  assert.equal(timers.check().length, 1);
  assert.equal(nextOf(timers), iso(local(2026, 0, 15, 12)));
  // Fifty-nine minutes late is still one moment missed: the next is a minute away.
  w.clock.set(local(2026, 0, 15, 12, 59));
  assert.equal(timers.check().length, 1);
  assert.equal(nextOf(timers), iso(local(2026, 0, 15, 13)), "counted from the due moment");
});

test("an interval whose moments passed for hours fires once, and counts the next from now", (t) => {
  const w = world(t);
  w.clock.set(local(2026, 0, 15, 8));
  const { timers, calls } = rig(w.ctx, QUARTER);
  timers.set("sweep", { enabled: true });
  const now = local(2026, 0, 15, 11, 7);
  w.clock.set(now);
  const done = timers.check();
  assert.deepEqual(done.map((firing) => [firing.dueAt, firing.result]), [[iso(local(2026, 0, 15, 8, 15)), { note: "call 1" }]]);
  assert.equal(calls.length, 1, "twelve moments passed: one firing");
  assert.equal(nextOf(timers), iso(now + 15 * MINUTE), "counted from now, not from the moment missed");
  assert.deepEqual(timers.check(), []);
});

test("an hourly timer down for an hour and a half: one firing, and the next a whole hour from now", (t) => {
  const w = world(t);
  w.clock.set(local(2026, 0, 15, 9));
  const { timers, calls } = rig(w.ctx, { kind: "interval", everyMinutes: 60 });
  timers.set("sweep", { enabled: true });
  const now = local(2026, 0, 15, 11, 30);
  w.clock.set(now);
  assert.equal(timers.check().length, 1, "two moments passed: one firing");
  assert.equal(calls.length, 1);
  assert.equal(nextOf(timers), iso(now + HOUR), "more than one was missed: counted from now");
  assert.deepEqual(timers.check(), []);
});

test("a weekly timer missed by days fires once, and keeps its weekday", (t) => {
  const w = world(t);
  w.clock.set(local(2026, 0, 14, 12));
  const { timers, calls } = rig(w.ctx, { kind: "weekly", time: "09:00", weekday: 1 });
  timers.set("sweep", { enabled: true });
  assert.equal(nextOf(timers), iso(local(2026, 0, 19, 9)), "the Monday after a Wednesday");
  w.clock.set(local(2026, 0, 24, 10));
  assert.deepEqual(timers.check().map((firing) => firing.dueAt), [iso(local(2026, 0, 19, 9))]);
  assert.equal(calls.length, 1);
  assert.equal(nextOf(timers), iso(local(2026, 0, 26, 9)), "the next Monday: the moment after the one missed is still ahead, so it is kept");
  assert.deepEqual(timers.check(), []);
});

test("the clock set back after a moment fired: nothing fires until a moment has passed again", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, DAILY);
  timers.set("sweep", { enabled: true });
  const moment = local(2026, 0, 15, 9, 0, 30);
  w.clock.set(moment);
  assert.equal(timers.check().length, 1);
  // Back to before the moment, and then to the same moment again: it is an instant that was spent, not a time of day.
  w.clock.set(local(2026, 0, 15, 8, 45));
  assert.deepEqual(timers.check(), []);
  w.clock.set(moment);
  assert.deepEqual(timers.check(), []);
  // Back over a day: the next moment is further away now, and simply waits.
  w.clock.set(local(2026, 0, 14, 12));
  assert.deepEqual(timers.check(), []);
  w.clock.set(local(2026, 0, 16, 9));
  assert.equal(timers.check().length, 1);
  w.clock.set(local(2026, 0, 15, 9, 0, 30));
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 2);
});

test("the clock set forward over a moment: it fires once", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, DAILY);
  timers.set("sweep", { enabled: true });
  // A sleep of the machine, or a clock corrected: a day and a second went by.
  const now = local(2026, 0, 16, 9, 0, 1);
  w.clock.set(now);
  assert.deepEqual(timers.check().map((firing) => firing.dueAt), [iso(local(2026, 0, 15, 9))]);
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 1);
  assert.deepEqual([nextOf(timers), rowOf(timers, "sweep").lastFiredAt], [iso(local(2026, 0, 17, 9)), iso(now)], "the next counts from now");
});

test("two Timers on one ledger at the same moment: the action runs once", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const fired: string[] = [];
  const a = createTimers(w.ctx);
  const b = createTimers(w.reopen());
  a.register(counting("sweep", DAILY, fired));
  b.register(counting("sweep", DAILY, fired));
  a.set("sweep", { enabled: true });
  w.clock.set(local(2026, 0, 15, 9, 0, 1));
  assert.equal([...a.check(), ...b.check()].length, 1);
  assert.deepEqual(b.check(), []);
  assert.deepEqual(a.check(), []);
  assert.deepEqual(fired, ["sweep"]);
});

test("onChange is called once after a check that fired something, and not when nothing did", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  let failing = false;
  timers.register({ id: "sweep", title: "Sweep", spec: QUARTER, fire: () => { if (failing) throw new Error("no"); return { note: "swept" }; } });
  let heard = 0;
  const remove = timers.onChange(() => {
    heard += 1;
  });
  timers.set("sweep", { enabled: true });
  heard = 0;
  assert.deepEqual(timers.check(), []);
  assert.equal(heard, 0, "nothing was due");
  w.clock.advance(15 * MINUTE);
  assert.equal(timers.check().length, 1);
  assert.equal(heard, 1, "something fired");
  assert.deepEqual(timers.check(), []);
  assert.equal(heard, 1, "nothing fired the second time");
  failing = true;
  w.clock.advance(15 * MINUTE);
  assert.equal(timers.check().length, 1);
  assert.equal(heard, 2, "a firing that failed changed the ledger: it is told");
  remove();
  w.clock.advance(15 * MINUTE);
  assert.equal(timers.check().length, 1);
  assert.equal(heard, 2, "the listener was removed");
});

test("a change an action makes as it fires is told once, with the firing, after the commit", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  timers.register(counting("other", DAILY, []));
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: QUARTER,
    fire: () => {
      timers.set("other", { enabled: true });
      return { note: "turned another on" };
    },
  });
  timers.set("sweep", { enabled: true });
  let heard = 0;
  timers.onChange(() => {
    heard += 1;
    // Told after the commit: the listener sees what the action wrote and what the check wrote, together.
    assert.equal(rowOf(timers, "other").enabled, true);
    assert.equal(rowOf(timers, "sweep").lastFiredKey, iso(T0 + 15 * MINUTE));
  });
  w.clock.advance(15 * MINUTE);
  assert.equal(timers.check().length, 1);
  assert.equal(heard, 1);
});
