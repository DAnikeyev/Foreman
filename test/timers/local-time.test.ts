// The local times of §6.4.5, on a day when the machine's zone moves its clock: a time that is not
// there on a day fires an hour later that day; one that is there twice fires the first; and a zone
// that changed is not detected: the stored instant fires once, and the next moment is computed in
// the new zone. The test's own process is put in a zone for the time of a test. Every moment is
// computed with the `Date` constructors from the calendar: a test compares local times and lengths
// of a day, and never writes a zone offset.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { iso } from "../../src/core/index.ts";
import { nextAt, readSpec } from "../../src/timers/index.ts";
import { HOUR, local, rig, world } from "./helpers/harness.ts";

/** Its clock goes forward an hour one night in March, and back one night in November. */
const NEW_YORK = "America/New_York";
/** Its clock never moves. */
const TOKYO = "Asia/Tokyo";

const daily = (time: string, after: number): number => nextAt({ kind: "daily", time }, after) as number;

/** Puts the test's own process in a zone, and puts it back when the test ends. Returns what changes the zone again. */
function inZone(t: TestContext): (zone: string) => void {
  const before = process.env.TZ;
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  return (zone) => {
    process.env.TZ = zone;
  };
}

/** Says first that this runtime knows the zone, by a night of its spring change being an hour short: one built without the zone's data would make these tests say nothing. Puts the process in the zone. */
function movesItsClock(t: TestContext): void {
  inZone(t)(NEW_YORK);
  const saturday = daily("09:00", local(2026, 2, 6, 12));
  assert.equal(daily("09:00", saturday) - saturday, 23 * HOUR, `this runtime does not know the zone ${NEW_YORK}`);
}

/** The local wall clock of a moment: the month from 0, as `Date` counts it. */
function wall(at: number): number[] {
  const date = new Date(at);
  return [date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()];
}

test("a daily time that is not there on a day, when the zone moves its clock forward, fires an hour later that day", (t) => {
  movesItsClock(t);
  // That Sunday at two in the night the clock goes on to three, and half past two never comes.
  const sunday = daily("02:30", local(2026, 2, 8, 0, 5));
  assert.deepEqual(wall(sunday), [2, 8, 3, 30], "half past two is not on that day: half past three is");
  // The day before and the day after, it is half past two.
  assert.deepEqual(wall(daily("02:30", local(2026, 2, 7, 0, 5))), [2, 7, 2, 30]);
  assert.deepEqual(wall(daily("02:30", local(2026, 2, 9, 0, 5))), [2, 9, 2, 30]);
  // A one-shot given at that local time is moved the same way: into the moment the zone gives it.
  const oneShot = readSpec({ kind: "one-shot", at: "2026-03-08T02:30:00" }, "timer a");
  assert.equal(oneShot.kind === "one-shot" && oneShot.at, iso(sunday));
});

test("a daily time that is there twice on a day, when the zone moves its clock back, fires at the first", (t) => {
  movesItsClock(t);
  // That Sunday at two the clock goes back to one, and half past one comes twice.
  const saturday = daily("09:00", local(2026, 9, 31, 0, 5));
  const first = daily("01:30", saturday);
  assert.deepEqual(wall(first), [10, 1, 1, 30]);
  // Sixteen hours and a half after nine in the morning of the day before: the first of the two. The second is an hour later.
  assert.equal(first - saturday, 16.5 * HOUR);
  // A one-shot given at that local time is read into the first too.
  const oneShot = readSpec({ kind: "one-shot", at: "2026-11-01T01:30:00" }, "timer a");
  assert.equal(oneShot.kind === "one-shot" && oneShot.at, iso(first));
});

test("a daily timer keeps its local time on a day the zone makes an hour short, and on one it makes an hour long", (t) => {
  movesItsClock(t);
  const saturday = daily("09:00", local(2026, 2, 6, 12));
  const sunday = daily("09:00", saturday);
  const monday = daily("09:00", sunday);
  assert.deepEqual([wall(saturday), wall(sunday), wall(monday)], [[2, 7, 9, 0], [2, 8, 9, 0], [2, 9, 9, 0]]);
  assert.deepEqual([sunday - saturday, monday - sunday], [23 * HOUR, 24 * HOUR], "the night is an hour short: nine is still nine");
  const halloween = daily("09:00", local(2026, 9, 30, 12));
  const firstOfNovember = daily("09:00", halloween);
  const secondOfNovember = daily("09:00", firstOfNovember);
  assert.deepEqual([wall(halloween), wall(firstOfNovember), wall(secondOfNovember)], [[9, 31, 9, 0], [10, 1, 9, 0], [10, 2, 9, 0]]);
  assert.deepEqual([firstOfNovember - halloween, secondOfNovember - firstOfNovember], [25 * HOUR, 24 * HOUR], "the night is an hour long: nine is still nine");
});

test("through the registry: the moment of such a day is one instant, and it fires once", (t) => {
  movesItsClock(t);
  const w = world(t);
  w.clock.set(local(2026, 2, 7, 12));
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "02:30" });
  timers.set("sweep", { enabled: true });
  assert.equal(timers.get("sweep")?.nextRunAt, iso(local(2026, 2, 8, 3, 30)), "the moment of a time that is not there: an hour on");
  // Half past one of that night is not yet: the moment is half past three.
  w.clock.set(local(2026, 2, 8, 1, 30));
  assert.deepEqual(timers.check(), []);
  w.clock.set(local(2026, 2, 8, 3, 30));
  assert.equal(timers.check().length, 1);
  assert.equal(timers.get("sweep")?.nextRunAt, iso(local(2026, 2, 9, 2, 30)), "and the next day is half past two again");
  assert.equal(calls.length, 1);
});

test("the zone of the machine changed: the stored instant fires once, at the wrong local time, and the next moment is in the new zone", (t) => {
  const zone = inZone(t);
  movesItsClock(t);
  const w = world(t);
  w.clock.set(local(2026, 0, 15, 8));
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "09:00" });
  timers.set("sweep", { enabled: true });
  const stored = iso(local(2026, 0, 15, 9));
  assert.equal(timers.get("sweep")?.nextRunAt, stored);
  // The machine is taken to a zone where the same wall clock is another moment: nothing recomputes the stored one.
  zone(TOKYO);
  assert.notEqual(local(2026, 0, 15, 9), Date.parse(stored), `this runtime does not know the zone ${TOKYO}`);
  assert.equal(timers.get("sweep")?.nextRunAt, stored, "not detected");
  // When the stored instant comes, it fires once: at eleven at night there.
  w.clock.set(Date.parse(stored) + 1000);
  assert.deepEqual(timers.check().map((firing) => firing.dueAt), [stored]);
  assert.deepEqual(wall(Date.parse(stored)).slice(2), [23, 0], "the wrong local time");
  assert.equal(calls.length, 1);
  // And the next moment is nine in the morning of the new zone.
  const next = timers.get("sweep")?.nextRunAt;
  assert.equal(next, iso(local(2026, 0, 16, 9)));
  assert.deepEqual(wall(Date.parse(next as string)), [0, 16, 9, 0]);
});

test("a one-shot's moment, read in one zone, is the same instant in another", (t) => {
  const zone = inZone(t);
  movesItsClock(t);
  const spec = readSpec({ kind: "one-shot", at: "2026-05-01T09:00:00" }, "timer a");
  const read = spec.kind === "one-shot" ? spec.at : "";
  assert.equal(read, iso(local(2026, 4, 1, 9)), "read as the machine's local time where it was given");
  zone(TOKYO);
  assert.notEqual(local(2026, 4, 1, 9), Date.parse(read), "nine in the morning there is another moment: the instant was not read again");
  assert.equal(nextAt(spec, Date.parse(read) - 1), Date.parse(read));
});

test("through the registry on the night the clock goes back: it fires once, at the first, and not again at the second", (t) => {
  movesItsClock(t);
  const w = world(t);
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "01:30" });
  // Half past one in the morning of the Saturday before.
  w.clock.set(local(2026, 9, 31, 1, 30));
  timers.set("sweep", { enabled: true });
  const first = local(2026, 10, 1, 1, 30);
  assert.equal(timers.get("sweep")?.nextRunAt, iso(first), "the first of the two");
  // The second ten past one of the Sunday: an hour after the first ten past one, and the same wall clock.
  const secondTenPast = local(2026, 10, 1, 1, 10) + HOUR;
  assert.deepEqual(wall(secondTenPast), [10, 1, 1, 10]);
  w.clock.set(secondTenPast);
  // The first half past one passed while nothing looked: it fires for that moment, once. The next is tomorrow: the second half past one is not a moment.
  assert.deepEqual(timers.check().map((firing) => firing.dueAt), [iso(first)]);
  assert.equal(timers.get("sweep")?.nextRunAt, iso(local(2026, 10, 2, 1, 30)), "tomorrow, and not the second half past one of today");
  // The second half past one comes: nothing.
  const second = local(2026, 10, 1, 1, 30) + HOUR;
  assert.deepEqual(wall(second), [10, 1, 1, 30]);
  w.clock.set(second);
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 1);
});

test("a change made in the hour a day loses, and in the second of a doubled hour, writes a moment ahead of now", (t) => {
  movesItsClock(t);
  const w = world(t);
  const autumn = rig(w.ctx, { kind: "daily", time: "01:30" }, "autumn", "Autumn");
  // The second ten past one of that Sunday, by the wall clock: the half past one of today was the first, and went by forty minutes ago.
  const secondTenPast = local(2026, 10, 1, 1, 10) + HOUR;
  assert.deepEqual(wall(secondTenPast), [10, 1, 1, 10]);
  w.clock.set(secondTenPast);
  // Turned on now: not the half past one that the wall clock still has ahead, for that one passed. Tomorrow.
  assert.equal(autumn.timers.set("autumn", { enabled: true }).nextRunAt, iso(local(2026, 10, 2, 1, 30)));
  assert.deepEqual(autumn.timers.check(), []);

  const spring = rig(w.ctx, { kind: "daily", time: "02:30" }, "spring", "Spring");
  // One in the morning of the Sunday: half past two is not on that day, and the zone gives half past three.
  w.clock.set(local(2026, 2, 8, 1, 0));
  assert.equal(spring.timers.set("spring", { enabled: true }).nextRunAt, iso(local(2026, 2, 8, 3, 30)));
  assert.deepEqual(spring.timers.check(), []);
  // Turned on again at five past half past three, after that moment: tomorrow.
  w.clock.set(local(2026, 2, 8, 3, 35));
  assert.equal(spring.timers.set("spring", { enabled: true }).nextRunAt, iso(local(2026, 2, 9, 2, 30)));
  assert.deepEqual(spring.timers.check(), []);
  assert.deepEqual([autumn.calls.length, spring.calls.length], [0, 0]);
});
