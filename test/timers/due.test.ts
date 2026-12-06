// What a check takes, and in what order (§6.4.3, step 1): every timer that is on and due, the oldest
// first; all of it in one transaction; a row whose action is not in the process waits; and a row
// that cannot be read is turned off, and stops no other timer. And what is never due: the moment a
// change writes, which is why no check runs at a change (§7.4, "Against the scope text").
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import type { TimerPatch, TimerSpec } from "../../src/timers/index.ts";
import { DAILY, DAY, MINUTE, QUARTER, SECOND, T0, counting, eventsOf, local, rig, rowOf, said, stored, world } from "./helpers/harness.ts";

test("what is due fires oldest first, and by id when two are of one moment", (t) => {
  const w = world(t);
  const fired: string[] = [];
  const timers = createTimers(w.ctx);
  // Registered in an order that is neither: the order comes from the ledger.
  for (const id of ["late", "twin-b", "early", "twin-a"]) timers.register(counting(id, QUARTER, fired));
  w.clock.set(local(2026, 0, 15, 8, 45));
  for (const id of ["twin-b", "early", "twin-a"]) timers.set(id, { enabled: true });
  w.clock.set(local(2026, 0, 15, 9));
  timers.set("late", { enabled: true });
  w.clock.set(local(2026, 0, 15, 9, 30));
  assert.deepEqual(timers.check().map((firing) => [firing.id, firing.dueAt]), [
    ["early", iso(local(2026, 0, 15, 9))],
    ["twin-a", iso(local(2026, 0, 15, 9))],
    ["twin-b", iso(local(2026, 0, 15, 9))],
    ["late", iso(local(2026, 0, 15, 9, 15))],
  ]);
  assert.deepEqual(fired, ["early", "twin-a", "twin-b", "late"]);
});

test("the action runs inside the transaction that spent its moment: it sees the next one, and nothing else does yet", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const due = T0 + 15 * MINUTE;
  const outsider = createTimers(w.reopen());
  const seen: unknown[] = [];
  const timers = createTimers(w.ctx);
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: QUARTER,
    fire: (action) => {
      // Read through this connection, and through another.
      seen.push([createTimers(action).get("sweep")?.nextRunAt, createTimers(action).get("sweep")?.lastFiredKey, outsider.get("sweep")?.nextRunAt]);
      return { note: "swept" };
    },
  });
  timers.set("sweep", { enabled: true });
  w.clock.set(due);
  assert.equal(timers.check().length, 1);
  assert.deepEqual(seen, [[iso(due + 15 * MINUTE), iso(due), iso(due)]], "the action sees the schedule moved; another connection still sees the moment due, as nothing is committed");
  assert.equal(outsider.get("sweep")?.nextRunAt, iso(due + 15 * MINUTE), "committed with the firing");
});

test("a due row whose action is not registered in a process waits for one that has it", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const mine = rig(w.ctx, DAILY);
  mine.timers.set("sweep", { enabled: true });
  w.clock.set(local(2026, 0, 15, 9));
  // A command that registered nothing: it has no action to run.
  const command = createTimers(w.reopen());
  assert.deepEqual(command.check(), []);
  assert.equal(rowOf(mine.timers, "sweep").lastFiredKey, null, "a process that could do nothing with the moment did not spend it");
  assert.equal(mine.timers.check().length, 1);
});

test("a timer that is off is never due, whatever moment its row still holds", (t) => {
  const w = world(t);
  const { timers, calls } = rig(w.ctx, DAILY);
  execute(w.ctx.ledger, "UPDATE timers SET nextRunAt = '2000-01-01T00:00:00.000Z' WHERE id = 'sweep'", []);
  w.clock.set(T0);
  assert.deepEqual(timers.check(), []);
  assert.deepEqual(calls, []);
});

/** A Thursday, the fifteenth of January, at the instants nearest to an edge: that of a time itself, with and without a fraction, midnight, and the last of a day. */
const EDGES: [string, number][] = [
  ["the instant of a time", local(2026, 0, 15, 8, 30)],
  ["a fraction after a time", local(2026, 0, 15, 8, 30, 0, 500)],
  ["midnight", local(2026, 0, 15)],
  ["the last instant of a day", local(2026, 0, 15, 23, 59, 59, 999)],
];

for (const [edge, now] of EDGES) {
  test(`nothing is due at a change: a new row is off, and the moment a change writes is ahead of now, at ${edge}`, (t) => {
    const w = world(t);
    w.clock.set(now);
    const timers = createTimers(w.ctx);
    const fired: string[] = [];
    // 4 is Thursday: today. The one-shot is the nearest a moment can be, a second ahead.
    const specs: TimerSpec[] = [
      { kind: "interval", everyMinutes: 15 },
      { kind: "daily", time: "08:30" },
      { kind: "daily", time: "00:00" },
      { kind: "daily", time: "23:59" },
      { kind: "weekly", time: "08:30", weekday: 4 },
      { kind: "weekly", time: "00:00", weekday: 4 },
      { kind: "weekly", time: "23:59", weekday: 4 },
      { kind: "one-shot", at: iso(now + SECOND) },
    ];
    for (const [n, spec] of specs.entries()) {
      const id = `change-${n}`;
      timers.register(counting(id, spec, fired));
      const row = rowOf(timers, id);
      assert.deepEqual([row.enabled, row.nextRunAt], [false, null], `${id}: off, with no moment`);
      assert.deepEqual(timers.check(), [], `${id}: after the registration`);
      // Turned on, and then given another spec while on: the next moment counts from now both times, for every kind.
      const changes: TimerPatch[] = [{ enabled: true }, { spec: specs[(n + 1) % specs.length], enabled: true }];
      for (const change of changes) {
        const on = timers.set(id, change);
        assert.ok(on.enabled && on.nextRunAt !== null && Date.parse(on.nextRunAt) > now, `${id} at ${iso(now)}: on, and its next moment ${on.nextRunAt} is ahead of now`);
        assert.deepEqual(timers.check(), [], `${id}: after the change`);
      }
    }
    assert.deepEqual(fired, []);
    // The emptiness was of nothing being due, and not of rows that were off or had no action here: a month later, every one fires, once.
    w.clock.advance(31 * DAY);
    assert.equal(timers.check().length, specs.length);
    assert.equal(fired.length, specs.length);
  });
}

test("a due row that cannot be read is turned off with what is wrong on it, once; the other timers go on", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const fired: string[] = [];
  const timers = createTimers(w.ctx);
  for (const id of ["sweep", "broken"]) timers.register(counting(id, QUARTER, fired));
  timers.set("sweep", { enabled: true });
  timers.set("broken", { enabled: true });
  execute(w.ctx.ledger, "UPDATE timers SET kind = 'hourly' WHERE id = 'broken'", []);
  const due = T0 + 15 * MINUTE;
  w.clock.set(due);
  const done = timers.check();
  // Of one moment, by id: the one that could not be read went first, and alone in its failure.
  assert.deepEqual(done.map((firing) => [firing.id, firing.dueAt]), [
    ["broken", iso(due)],
    ["sweep", iso(due)],
  ]);
  const result = done[0].result;
  assert.ok("error" in result);
  assert.match(result.error, /^it is turned off, for its row cannot be read: the stored timer broken: kind must be "interval", "daily", "weekly" or "one-shot" \(got "hourly"\): give one of \{ "kind": "interval"/);
  assert.deepEqual(fired, ["sweep"], "the other timer fired");
  assert.deepEqual(stored(w, "broken"), { enabled: 0, nextRunAt: null, lastFiredAt: iso(due), lastFiredKey: null, lastError: result.error });
  assert.deepEqual(eventsOf(w.ctx, "timer.failed").map((event) => [event.message, event.data]), [[`broken failed: ${result.error}`, { timer: "broken" }]]);
  // Not told of at every look.
  w.clock.advance(15 * MINUTE);
  assert.deepEqual(timers.check().map((firing) => firing.id), ["sweep"]);
  assert.equal(said(w.ctx, "timer.failed").length, 1);
});

test("a due moment that is not a moment is turned off the same way", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, DAILY);
  timers.set("sweep", { enabled: true });
  execute(w.ctx.ledger, "UPDATE timers SET nextRunAt = '' WHERE id = 'sweep'", []);
  const error = [
    'it is turned off, for its row cannot be read: the stored timer sweep: nextRunAt is not a moment (got "").',
    'Set it again with "foreman timer set sweep \'{ "kind": "daily", "time": "09:00" }\'"',
  ].join(" ");
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: null, result: { error } }]);
  assert.deepEqual(stored(w, "sweep"), { enabled: 0, nextRunAt: null, lastFiredAt: iso(T0), lastFiredKey: null, lastError: error });
  assert.deepEqual(calls, []);
});
