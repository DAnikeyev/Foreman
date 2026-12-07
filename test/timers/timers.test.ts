// The registry: what a registration makes, what a change writes and what it refuses (§6.4.6), and
// what is told when a row was changed by hand into what is no spec.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso, recentEvents } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import type { TimerDefinition, TimerPatch, TimerSpec } from "../../src/timers/index.ts";
import { HOUR, MINUTE, SECOND, T0, eventsOf, local, quiet, refused, rig, rowOf, said, world } from "./helpers/harness.ts";

const ID_SHAPE = "a timer id must match ^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$";

function definition(id: string, spec: TimerSpec = { kind: "daily", time: "09:00" }): TimerDefinition {
  return { id, title: "Sweep", spec, fire: () => ({ note: "swept" }) };
}

test("register makes a row that is off, with the definition's spec and no next run", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const row = { id: "sweep", title: "Sweep", spec: { kind: "daily", time: "09:00" }, enabled: false, nextRunAt: null, lastFiredAt: null, lastFiredKey: null, lastError: null, updatedAt: iso(T0) };
  assert.deepEqual(timers.get("sweep"), row);
  assert.deepEqual(timers.list(), [row]);
  assert.equal(timers.get("nobody"), undefined);
  assert.deepEqual(timers.check(), []);
});

test("list is by id, whatever the order of registration", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  for (const id of ["zeta", "alpha", "role:zeta", "role:alpha"]) timers.register(definition(id));
  assert.deepEqual(timers.list().map((row) => row.id), ["alpha", "role:alpha", "role:zeta", "zeta"]);
});

test("a second registration of an id is refused, and changes nothing", (t) => {
  const w = world(t);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const other = { ...definition("sweep", { kind: "interval", everyMinutes: 15 }), title: "Another" };
  refused(() => timers.register(other), "config", "timer sweep is registered twice: a timer definition is registered once", "the same id again");
  assert.deepEqual(timers.list().map((row) => [row.title, row.spec.kind]), [["Sweep", "daily"]]);
});

test("a row that is there keeps its spec and its switch; the title follows the definition", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const first = rig(w.ctx, { kind: "daily", time: "09:00" });
  first.timers.set("sweep", { spec: { kind: "interval", everyMinutes: 30 }, enabled: true });
  const kept = rowOf(first.timers, "sweep");
  assert.deepEqual([kept.enabled, kept.nextRunAt], [true, iso(T0 + 30 * MINUTE)]);
  // Another process on the same ledger, or the next start of the server, with the role renamed.
  const second = createTimers(w.reopen());
  second.register({ ...definition("sweep"), title: "Sweep the floor" });
  assert.deepEqual(second.get("sweep"), { ...kept, title: "Sweep the floor" });
  // What the first registered is still what fires it there.
  assert.equal(first.timers.get("sweep")?.title, "Sweep the floor");
});

test("an id of the wrong shape is refused, and so is a definition that is not whole", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  for (const id of ["routine", "role:researcher", "desk:cleanup", "desk:cleanup:daily", "a", "a-b2:c-d"]) timers.register(definition(id));
  for (const id of ["Sweep", "1abc", "-abc", "a:", ":a", "a::b", "a:B", "a b", "", "role:"]) {
    refused(() => timers.register(definition(id)), "config", `${ID_SHAPE} (got ${JSON.stringify(id)})`, `the id ${JSON.stringify(id)}`);
  }
  assert.deepEqual(timers.list().map((row) => row.id), ["a", "a-b2:c-d", "desk:cleanup", "desk:cleanup:daily", "role:researcher", "routine"]);

  const noAction = { id: "sweep", title: "Sweep", spec: { kind: "daily", time: "09:00" }, fire: undefined } as unknown as TimerDefinition;
  const refusedDefinitions: [TimerDefinition, string][] = [
    [{ ...definition("sweep"), spec: { kind: "daily", time: "9:00" } }, 'timer sweep: time must be "HH:MM", from 00:00 to 23:59 (got "9:00")'],
    [{ ...definition("sweep"), title: "" }, 'timer sweep: title must be a non-empty text (got "")'],
    [{ ...definition("sweep"), title: " " }, 'timer sweep: title must be a non-empty text (got " ")'],
    [noAction, "timer sweep: fire must be a function (got undefined)"],
    [undefined as unknown as TimerDefinition, `${ID_SHAPE} (got undefined)`],
  ];
  for (const [bad, message] of refusedDefinitions) refused(() => timers.register(bad), "config", message, "a definition that is not whole");
  assert.equal(timers.get("sweep"), undefined, "a definition that was refused wrote no row");
});

test("set enabled: true counts the next moment from now; enabled: false clears it; both write timer.changed", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const on = timers.set("sweep", { enabled: true });
  assert.deepEqual([on.enabled, on.nextRunAt, on.lastFiredAt, on.updatedAt], [true, iso(local(2026, 0, 15, 9)), null, iso(T0)]);
  const off = timers.set("sweep", { enabled: false });
  assert.deepEqual([off.enabled, off.nextRunAt], [false, null]);
  assert.deepEqual(said(w.ctx, "timer.changed"), [`sweep: daily at 09:00; next run at ${iso(local(2026, 0, 15, 9))}`, "sweep: off"]);
  assert.deepEqual(eventsOf(w.ctx, "timer.changed").map((event) => [event.at, event.data]), [
    [iso(T0), { timer: "sweep" }],
    [iso(T0), { timer: "sweep" }],
  ]);
});

test("a daily time that passed today waits for tomorrow when the timer is turned on", (t) => {
  const w = world(t);
  w.clock.set(local(2026, 0, 15, 10));
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  assert.equal(timers.set("sweep", { enabled: true }).nextRunAt, iso(local(2026, 0, 16, 9)));
  // Turned on again, the moment is counted from now again: the timer waits a whole day more.
  w.clock.set(local(2026, 0, 15, 11));
  assert.equal(timers.set("sweep", { enabled: true }).nextRunAt, iso(local(2026, 0, 16, 9)));
});

test("set with a spec replaces the old one, and the switch stays as it was", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  // Off stays off: there is no next moment.
  const off = timers.set("sweep", { spec: { kind: "weekly", time: "10:00", weekday: 1 } });
  assert.deepEqual([off.enabled, off.nextRunAt, off.spec], [false, null, { kind: "weekly", time: "10:00", weekday: 1 }]);
  // On stays on: the next moment is counted from now, with the new spec.
  timers.set("sweep", { enabled: true });
  const on = timers.set("sweep", { spec: { kind: "interval", everyMinutes: 60 } });
  assert.deepEqual([on.enabled, on.nextRunAt], [true, iso(T0 + HOUR)]);
  // Both at once: the spec is replaced, then the switch is applied.
  const tomorrow = timers.set("sweep", { spec: { kind: "daily", time: "08:00" }, enabled: true });
  assert.deepEqual([tomorrow.enabled, tomorrow.nextRunAt], [true, iso(local(2026, 0, 16, 8))], "eight has passed today");
  const both = timers.set("sweep", { spec: { kind: "one-shot", at: iso(T0 + 2 * HOUR) }, enabled: false });
  assert.deepEqual([both.enabled, both.nextRunAt, both.spec], [false, null, { kind: "one-shot", at: iso(T0 + 2 * HOUR) }]);
  assert.deepEqual(said(w.ctx, "timer.changed"), [
    "sweep: off",
    `sweep: weekly on Monday at 10:00; next run at ${iso(local(2026, 0, 19, 10))}`,
    `sweep: every 60 min; next run at ${iso(T0 + HOUR)}`,
    `sweep: daily at 08:00; next run at ${iso(local(2026, 0, 16, 8))}`,
    "sweep: off",
  ]);
});

test("set with nothing given changes nothing: no write, no event", (t) => {
  const w = world(t);
  w.clock.advance(MINUTE);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  timers.set("sweep", { enabled: true });
  const before = timers.get("sweep");
  const events = recentEvents(w.ctx.ledger).length;
  w.clock.advance(HOUR);
  assert.deepEqual(timers.set("sweep", {}), before);
  assert.equal(recentEvents(w.ctx.ledger).length, events);
});

test("set refuses a change that is not one, and writes nothing", (t) => {
  const w = world(t);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const under = 'a change has enabled and spec only, and a spec goes under "spec": give { "enabled": true, "spec": { "kind": "daily", "time": "09:00" } }';
  const shapes = 'give { "enabled": true }, { "spec": { "kind": "daily", "time": "09:00" } }, or both';
  const wrong: [unknown, string][] = [
    [{ enabled: "yes" }, 'timer sweep: enabled must be true or false (got "yes")'],
    [{ enabled: 1 }, "timer sweep: enabled must be true or false (got 1)"],
    [{ enabled: null }, "timer sweep: enabled must be true or false (got null)"],
    // The body of the route of the page, given as it came: a spec beside `enabled` (§6.16). Here it goes under "spec".
    [{ kind: "daily", time: "09:00", enabled: true }, `timer sweep: unknown field "kind": ${under}`],
    [{ enabled: true, spec: { kind: "daily", time: "09:00" }, on: true }, `timer sweep: unknown field "on": ${under}`],
    ["daily", `timer sweep: the change must be an object (got "daily"): ${shapes}`],
    [null, `timer sweep: the change must be an object (got null): ${shapes}`],
    [{ spec: { kind: "weekly", time: "09:00" } }, "timer sweep: weekday is needed"],
  ];
  for (const [patch, message] of wrong) {
    refused(() => timers.set("sweep", patch as TimerPatch), "config", message, `the change ${JSON.stringify(patch)}`);
  }
  assert.deepEqual(timers.get("sweep")?.enabled, false);
  assert.deepEqual(said(w.ctx, "timer.changed"), []);
  // Given as `set` takes it, with the spec under "spec", the same change is taken.
  assert.equal(timers.set("sweep", { enabled: true, spec: { kind: "daily", time: "09:00" } }).enabled, true);
});

test("set with a one-shot whose moment has passed is refused, and nothing is written", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const past = iso(T0 - MINUTE);
  refused(() => timers.set("sweep", { spec: { kind: "one-shot", at: past } }), "config", `timer sweep: ${past} is not after now: give a moment ahead`, "a moment in the past");
  refused(() => timers.set("sweep", { spec: { kind: "one-shot", at: iso(T0) }, enabled: true }), "config", `timer sweep: ${iso(T0)} is not after now: give a moment ahead`, "the moment itself is not ahead");
  assert.deepEqual(timers.get("sweep")?.spec, { kind: "daily", time: "09:00" });
  assert.deepEqual(said(w.ctx, "timer.changed"), []);
  // A moment ahead is taken, and read into one instant.
  const set = timers.set("sweep", { spec: { kind: "one-shot", at: "2026-01-15T08:00:01" }, enabled: true });
  assert.deepEqual([set.enabled, set.nextRunAt, set.spec], [true, iso(T0 + SECOND), { kind: "one-shot", at: iso(T0 + SECOND) }]);
  assert.equal(said(w.ctx, "timer.changed").at(-1), `sweep: at ${iso(T0 + SECOND)}; next run at ${iso(T0 + SECOND)}`);
});

test("a one-shot that is on cannot be left on past its moment; turning it off is never refused", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const at = iso(T0 + HOUR);
  const { timers } = rig(w.ctx, { kind: "one-shot", at });
  // Time passed since the moment was given, and nothing fired it.
  w.clock.advance(2 * HOUR);
  const message = `timer sweep: ${at} is not after now: give a moment ahead`;
  refused(() => timers.set("sweep", { enabled: true }), "config", message, "turning on a one-shot whose moment passed");
  refused(() => timers.set("sweep", { spec: { kind: "one-shot", at } }), "config", message, "the same moment, given again");
  // On, with its moment passed while nothing ran: it can be turned off.
  execute(w.ctx.ledger, "UPDATE timers SET enabled = 1, nextRunAt = ? WHERE id = 'sweep'", [at]);
  refused(() => timers.set("sweep", { enabled: true }), "config", message, "left on");
  const off = timers.set("sweep", { enabled: false });
  assert.deepEqual([off.enabled, off.nextRunAt], [false, null]);
});

test("set and runNow on an id nobody has say what timers there are", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  refused(() => timers.set("nobody", { enabled: true }), 404, "no timer nobody: the timers are none", "set");
  refused(() => timers.runNow("nobody"), 404, "no timer nobody: the timers are none", "runNow");
  timers.register(definition("beta"));
  timers.register(definition("alpha"));
  refused(() => timers.set("nobody", { enabled: true }), 404, "no timer nobody: the timers are alpha, beta", "set");
  refused(() => timers.runNow("nobody"), 404, "no timer nobody: the timers are alpha, beta", "runNow");
});

test("with many timers, the refusal names twenty and says how many more there are", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  for (let n = 1; n <= 25; n += 1) timers.register(definition(`t${String(n).padStart(2, "0")}`));
  const ids = timers.list().map((row) => row.id);
  refused(() => timers.set("nobody", { enabled: true }), 404, `no timer nobody: the timers are ${ids.slice(0, 20).join(", ")}, and 5 more`, "twenty-five timers");
});

test("onChange is called once after a change that succeeded in this process, and not when nothing changed", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  let heard = 0;
  const remove = timers.onChange(() => {
    heard += 1;
  });
  timers.register(definition("sweep"));
  assert.equal(heard, 1, "a row was made");
  timers.set("sweep", { enabled: true });
  assert.equal(heard, 2, "a change");
  timers.set("sweep", {});
  assert.equal(heard, 2, "nothing given");
  const count = said(w.ctx, "timer.changed").length;
  refused(() => timers.set("sweep", { enabled: "yes" } as unknown as TimerPatch), "config", 'timer sweep: enabled must be true or false (got "yes")', "a refused change");
  assert.equal(heard, 2, "a refused change notifies nobody");
  timers.runNow("sweep");
  assert.equal(heard, 3, "a run by hand that fired");
  assert.equal(said(w.ctx, "timer.changed").length, count);
  remove();
  timers.set("sweep", { enabled: false });
  assert.equal(heard, 3, "the listener was removed");
  // A registration that found the row there made nothing: nobody is told.
  const other = createTimers(w.reopen());
  let otherHeard = 0;
  other.onChange(() => {
    otherHeard += 1;
  });
  other.register(definition("sweep"));
  assert.equal(otherHeard, 0);
});

test("a listener that throws is said, and the others are called", (t) => {
  const lines = quiet(t);
  const w = world(t);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  let heard = 0;
  timers.onChange(() => {
    throw new Error("the stream is gone");
  });
  timers.onChange(() => {
    heard += 1;
  });
  timers.set("sweep", { enabled: true });
  assert.equal(heard, 1);
  assert.deepEqual(lines, ["timers: a listener failed (the stream is gone)"]);
});

test("a row a hand made wrong is refused by a message that says how to set it again, and can be set again", (t) => {
  const w = world(t);
  const { timers } = rig(w.ctx, { kind: "daily", time: "09:00" });
  const again = "Set it again with \"foreman timer set sweep '{ \"kind\": \"daily\", \"time\": \"09:00\" }'\"";
  const stored = (sql: string): void => {
    execute(w.ctx.ledger, `UPDATE timers SET ${sql} WHERE id = 'sweep'`, []);
  };
  const unreadable = (message: string, tried: string): void => {
    refused(() => timers.get("sweep"), "config", `${message}. ${again}`, `${tried}, by get`);
    refused(() => timers.list(), "config", `${message}. ${again}`, `${tried}, by list`);
  };
  stored("kind = 'hourly'");
  const kinds = [
    'the stored timer sweep: kind must be "interval", "daily", "weekly" or "one-shot" (got "hourly"): give one of',
    '{ "kind": "interval", "everyMinutes": 120 }, { "kind": "daily", "time": "09:00" },',
    '{ "kind": "weekly", "time": "09:00", "weekday": 1 }, { "kind": "one-shot", "at": "2026-05-01T09:00:00" }',
  ].join(" ");
  unreadable(kinds, "a kind nobody knows");
  // A spec sets it right, though the stored one cannot be read.
  assert.deepEqual(timers.set("sweep", { spec: { kind: "weekly", time: "10:00", weekday: 1 } }).spec, { kind: "weekly", time: "10:00", weekday: 1 });

  stored("time = NULL");
  const needed = `the stored timer sweep: time is needed. ${again}`;
  unreadable("the stored timer sweep: time is needed", "a field that is not there");
  refused(() => timers.set("sweep", { enabled: true }), "config", needed, "a change that keeps the stored spec");
  // On, with a moment long past: a change that keeps its spec is refused the same way, and says what to run.
  stored("enabled = 1, nextRunAt = '2000-01-01T00:00:00.000Z'");
  refused(() => timers.set("sweep", { enabled: false }), "config", needed, "turning off a row that cannot be read");

  stored("weekday = 7");
  unreadable("the stored timer sweep: weekday must be a whole number from 0 to 6, with Sunday = 0 (got 7)", "a weekday out of range");
  stored("kind = 'one-shot', time = NULL, weekday = NULL, at = 'someday'");
  unreadable('the stored timer sweep: at must be an ISO 8601 moment, as "2026-05-01T09:00:00" or with a zone (got "someday")', "a moment that cannot be read");
});
