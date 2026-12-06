// The rules of a spec (§6.4.1) and of its next moment (§6.4.2), as pure functions. The local times
// of a day the machine's zone moves are in local-time.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { describeSpec, nextAt, readSpec } from "../../src/timers/index.ts";
import type { TimerSpec } from "../../src/timers/index.ts";
import { DAY, MINUTE, local, refused } from "./helpers/harness.ts";

/** A Thursday. */
const FROM = local(2026, 0, 15, 8, 30);
const WHERE = "timer routine";
const SHAPES =
  '{ "kind": "interval", "everyMinutes": 120 }, { "kind": "daily", "time": "09:00" }, { "kind": "weekly", "time": "09:00", "weekday": 1 }, { "kind": "one-shot", "at": "2026-05-01T09:00:00" }';

/** The `at` a one-shot is read into. */
function atOf(value: unknown): string {
  const spec = readSpec(value, "timer a");
  assert.equal(spec.kind, "one-shot");
  return (spec as { at: string }).at;
}

test("nextAt: an interval adds its minutes", () => {
  assert.equal(nextAt({ kind: "interval", everyMinutes: 15 }, FROM), FROM + 15 * MINUTE);
  assert.equal(nextAt({ kind: "interval", everyMinutes: 43200 }, FROM), FROM + 30 * DAY, "thirty days");
});

test("nextAt: a daily is today while its time is ahead, else tomorrow", () => {
  const daily = (time: string): number | null => nextAt({ kind: "daily", time }, FROM);
  assert.equal(daily("09:00"), local(2026, 0, 15, 9), "still ahead: today");
  assert.equal(daily("08:30"), local(2026, 0, 16, 8, 30), "the moment itself is not ahead: tomorrow");
  assert.equal(daily("08:29"), local(2026, 0, 16, 8, 29));
  assert.equal(daily("00:00"), local(2026, 0, 16, 0));
  assert.equal(daily("23:59"), local(2026, 0, 15, 23, 59));
  // The day after is taken from the calendar: at the end of a month, of a year, and of a February that has a 29th.
  assert.equal(nextAt({ kind: "daily", time: "23:59" }, local(2026, 0, 31, 23, 59, 30)), local(2026, 1, 1, 23, 59));
  assert.equal(nextAt({ kind: "daily", time: "09:00" }, local(2026, 11, 31, 10)), local(2027, 0, 1, 9));
  assert.equal(nextAt({ kind: "daily", time: "09:00" }, local(2028, 1, 28, 10)), local(2028, 1, 29, 9));
});

test("nextAt: a weekly finds the next seven days, each weekday once", () => {
  assert.equal(new Date(FROM).getDay(), 4, "a Thursday, as this test counts on");
  const weekly = (weekday: number): number => nextAt({ kind: "weekly", time: "09:00", weekday }, FROM) as number;
  assert.equal(weekly(4), local(2026, 0, 15, 9), "today: the time is still ahead");
  assert.equal(weekly(5), local(2026, 0, 16, 9), "Friday");
  assert.equal(weekly(6), local(2026, 0, 17, 9), "Saturday");
  assert.equal(weekly(0), local(2026, 0, 18, 9), "Sunday is 0");
  assert.equal(weekly(1), local(2026, 0, 19, 9), "Monday");
  assert.equal(weekly(2), local(2026, 0, 20, 9), "Tuesday");
  assert.equal(weekly(3), local(2026, 0, 21, 9), "Wednesday");
  // Today's weekday at a time that passed: next week.
  assert.equal(nextAt({ kind: "weekly", time: "08:00", weekday: 4 }, FROM), local(2026, 0, 22, 8));
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    const at = weekly(weekday);
    assert.ok(at > FROM, `weekday ${weekday}: the moment is ahead`);
    assert.equal(new Date(at).getDay(), weekday, `weekday ${weekday}: that day`);
    assert.ok(at <= local(2026, 0, 22, 9), `weekday ${weekday}: within the next seven days`);
  }
});

test("nextAt: a one-shot is its moment while that is ahead, and null once it is not", () => {
  assert.equal(nextAt({ kind: "one-shot", at: iso(FROM + MINUTE) }, FROM), FROM + MINUTE);
  assert.equal(nextAt({ kind: "one-shot", at: iso(FROM) }, FROM), null, "the moment itself is not ahead");
  assert.equal(nextAt({ kind: "one-shot", at: iso(FROM - 1) }, FROM), null, "in the past");
});

test("nextAt and describeSpec refuse a spec that was made wrong in code, by its field", () => {
  const wrong = { kind: "daily", time: "9:00" } as TimerSpec;
  refused(() => nextAt(wrong, FROM), "config", 'the spec: time must be "HH:MM", from 00:00 to 23:59 (got "9:00")', "nextAt of a wrong spec");
  refused(() => describeSpec({ kind: "sometimes" } as unknown as TimerSpec), "config", `the spec: kind must be "interval", "daily", "weekly" or "one-shot" (got "sometimes"): give one of ${SHAPES}`, "describeSpec of a wrong spec");
});

test("readSpec gives the fields of the kind alone", () => {
  assert.deepEqual(readSpec({ kind: "interval", everyMinutes: 15 }, "timer a"), { kind: "interval", everyMinutes: 15 });
  assert.deepEqual(readSpec({ kind: "interval", everyMinutes: 43200 }, "timer a"), { kind: "interval", everyMinutes: 43200 }, "thirty days");
  assert.deepEqual(readSpec({ kind: "daily", time: "00:00" }, "timer a"), { kind: "daily", time: "00:00" });
  assert.deepEqual(readSpec({ kind: "weekly", time: "23:59", weekday: 0 }, "timer a"), { kind: "weekly", time: "23:59", weekday: 0 }, "Sunday is 0");
});

test("readSpec reads a one-shot's moment into one instant: local time without a zone, that zone with one", () => {
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:00" }), iso(local(2026, 4, 1, 9)), "without a zone: the machine's local time");
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:30" }), iso(local(2026, 4, 1, 9, 0, 30)));
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:00+02:00" }), "2026-05-01T07:00:00.000Z", "two hours east of UTC");
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:00-05:30" }), "2026-05-01T14:30:00.000Z", "five hours and a half west");
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:30.500Z" }), "2026-05-01T09:00:30.500Z");
  assert.equal(atOf({ kind: "one-shot", at: "2026-05-01T09:00:00.123456Z" }), "2026-05-01T09:00:00.123Z", "the fraction is cut to the millisecond, never rounded");
  assert.equal(atOf({ kind: "one-shot", at: "0099-05-01T09:00:00Z" }), "0099-05-01T09:00:00.000Z", "a year under 100 is that year");
});

test("readSpec refuses a field the kind does not use, and says the shape of the whole spec to give", () => {
  const unused: [unknown, string][] = [
    [{ kind: "daily", time: "09:00", weekday: 1 }, 'timer routine: weekday is not used by a daily timer: give { "kind": "daily", "time": "09:00" }'],
    [{ kind: "daily", time: "09:00", everyMinutes: null }, 'timer routine: everyMinutes is not used by a daily timer: give { "kind": "daily", "time": "09:00" }'],
    [{ kind: "interval", everyMinutes: 60, time: "09:00" }, 'timer routine: time is not used by an interval timer: give { "kind": "interval", "everyMinutes": 120 }'],
    [{ kind: "interval", everyMinutes: 60, at: "2026-05-01T09:00:00" }, 'timer routine: at is not used by an interval timer: give { "kind": "interval", "everyMinutes": 120 }'],
    [{ kind: "weekly", time: "09:00", weekday: 1, at: "2026-05-01T09:00:00" }, 'timer routine: at is not used by a weekly timer: give { "kind": "weekly", "time": "09:00", "weekday": 1 }'],
    [{ kind: "one-shot", at: "2026-05-01T09:00:00", everyMinutes: 60 }, 'timer routine: everyMinutes is not used by a one-shot timer: give { "kind": "one-shot", "at": "2026-05-01T09:00:00" }'],
  ];
  for (const [value, message] of unused) refused(() => readSpec(value, WHERE), "config", message, JSON.stringify(value));
  // A field left out is nothing; one given as `undefined` in code is left out too.
  assert.deepEqual(readSpec({ kind: "daily", time: "09:00", weekday: undefined }, "timer a"), { kind: "daily", time: "09:00" });
});

test("readSpec refuses a field that is not there, a field nobody knows, and what is not an object", () => {
  const wrong: [unknown, string][] = [
    [{}, "timer routine: kind is needed"],
    [{ time: "09:00" }, "timer routine: kind is needed"],
    [{ kind: "interval" }, "timer routine: everyMinutes is needed"],
    [{ kind: "daily" }, "timer routine: time is needed"],
    [{ kind: "weekly", time: "09:00" }, "timer routine: weekday is needed"],
    [{ kind: "one-shot" }, "timer routine: at is needed"],
    [{ kind: "daily", time: "09:00", colour: "red" }, 'timer routine: unknown field "colour": the fields are kind, everyMinutes, time, weekday, at'],
    ["daily", `timer routine: the spec must be an object with a "kind" (got "daily"): give one of ${SHAPES}`],
    [null, `timer routine: the spec must be an object with a "kind" (got null): give one of ${SHAPES}`],
    [undefined, `timer routine: the spec must be an object with a "kind" (got undefined): give one of ${SHAPES}`],
    [[], `timer routine: the spec must be an object with a "kind" (got []): give one of ${SHAPES}`],
    [{ kind: "hourly" }, `timer routine: kind must be "interval", "daily", "weekly" or "one-shot" (got "hourly"): give one of ${SHAPES}`],
    [{ kind: 1 }, `timer routine: kind must be "interval", "daily", "weekly" or "one-shot" (got 1): give one of ${SHAPES}`],
  ];
  for (const [value, message] of wrong) refused(() => readSpec(value, WHERE), "config", message, JSON.stringify(value) ?? String(value));
});

test("readSpec refuses everyMinutes out of range, with the number that was given", () => {
  const shape = "timer routine: everyMinutes must be a whole number from 15 to 43200, a quarter of an hour to 30 days";
  const wrong: [unknown, string][] = [
    [14, "(got 14)"],
    [43201, "(got 43201)"],
    [0, "(got 0)"],
    [60.5, "(got 60.5)"],
    ["60", '(got "60")'],
    [null, "(got null)"],
    [true, "(got true)"],
  ];
  for (const [everyMinutes, got] of wrong) {
    refused(() => readSpec({ kind: "interval", everyMinutes }, WHERE), "config", `${shape} ${got}`, `everyMinutes ${String(everyMinutes)}`);
  }
});

test("readSpec refuses a time that is not HH:MM: the message of the contract, word for word", () => {
  const shape = 'timer routine: time must be "HH:MM", from 00:00 to 23:59';
  const wrong: [unknown, string][] = [
    ["9:00", '(got "9:00")'],
    ["24:00", '(got "24:00")'],
    ["09:60", '(got "09:60")'],
    ["09:5", '(got "09:5")'],
    ["0900", '(got "0900")'],
    [" 09:00", '(got " 09:00")'],
    [900, "(got 900)"],
    [null, "(got null)"],
  ];
  for (const [time, got] of wrong) {
    refused(() => readSpec({ kind: "daily", time }, WHERE), "config", `${shape} ${got}`, `time ${String(time)}`);
  }
});

test("readSpec refuses a weekday out of 0 to 6", () => {
  const shape = "timer routine: weekday must be a whole number from 0 to 6, with Sunday = 0";
  const wrong: [unknown, string][] = [
    [7, "(got 7)"],
    [-1, "(got -1)"],
    [1.5, "(got 1.5)"],
    ["1", '(got "1")'],
    [null, "(got null)"],
  ];
  for (const [weekday, got] of wrong) {
    refused(() => readSpec({ kind: "weekly", time: "09:00", weekday }, WHERE), "config", `${shape} ${got}`, `weekday ${String(weekday)}`);
  }
});

test("readSpec refuses an at that cannot be read as a moment", () => {
  const shape = 'timer routine: at must be an ISO 8601 moment, as "2026-05-01T09:00:00" or with a zone';
  const wrong: unknown[] = [
    "tomorrow",
    "2026-13-01T09:00:00",
    "2026-05-32T09:00:00",
    "2026-02-30T09:00:00",
    "2026-05-01T24:00:00",
    "2026-05-01T09:60:00",
    "2026-05-01T09:00:60",
    "2026-05-01T09:00:00+25:00",
    // A date alone is not a moment, and neither is a time written with a space.
    "2026-05-01",
    "2026-05-01 09:00:00",
    "2026-5-1T09:00:00",
    1770000000000,
    null,
  ];
  for (const at of wrong) {
    refused(() => readSpec({ kind: "one-shot", at }, WHERE), "config", `${shape} (got ${JSON.stringify(at)})`, `at ${String(at)}`);
  }
});

test("readSpec says where the spec was: a role's file, or a timer", () => {
  const where = "company/config/roles.json: roles[2].scheduleDefault";
  refused(() => readSpec({ kind: "weekly", time: "09:00", weekday: 9 }, where), "config", `${where}: weekday must be a whole number from 0 to 6, with Sunday = 0 (got 9)`, "a role's scheduleDefault");
});

test("describeSpec says a spec in the words of the event log", () => {
  assert.equal(describeSpec({ kind: "interval", everyMinutes: 60 }), "every 60 min");
  assert.equal(describeSpec({ kind: "interval", everyMinutes: 90 }), "every 90 min");
  assert.equal(describeSpec({ kind: "daily", time: "09:05" }), "daily at 09:05");
  assert.equal(describeSpec({ kind: "weekly", time: "09:05", weekday: 1 }), "weekly on Monday at 09:05");
  assert.equal(describeSpec({ kind: "weekly", time: "09:05", weekday: 0 }), "weekly on Sunday at 09:05");
  assert.equal(describeSpec({ kind: "one-shot", at: "2026-05-01T07:00:00.000Z" }), "at 2026-05-01T07:00:00.000Z");
});
