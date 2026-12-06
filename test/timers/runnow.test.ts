// `runNow` (§6.4.6): the operator's hand on a timer, whatever its schedule. The schedule does not
// move; what the action did is in the ledger and in the event log, with "(by the operator)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, execute, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import { MINUTE, T0, local, refused, rig, rowOf, said, world } from "./helpers/harness.ts";

const AGAIN = " Set it again with \"foreman timer set sweep '{ \"kind\": \"daily\", \"time\": \"09:00\" }'\"";
const WRONG_KIND = [
  'the stored timer sweep: kind must be "interval", "daily", "weekly" or "one-shot" (got "hourly"): give one of',
  '{ "kind": "interval", "everyMinutes": 120 }, { "kind": "daily", "time": "09:00" },',
  '{ "kind": "weekly", "time": "09:00", "weekday": 1 }, { "kind": "one-shot", "at": "2026-05-01T09:00:00" }',
].join(" ");

test("runNow runs the action and leaves the schedule where it was", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "09:00" });
  timers.set("sweep", { enabled: true });
  const schedule = rowOf(timers, "sweep");
  const at = local(2026, 0, 15, 8, 30);
  w.clock.set(at);
  assert.deepEqual(timers.runNow("sweep"), { id: "sweep", dueAt: null, result: { note: "call 1" } });
  assert.equal(calls.length, 1);
  const after = rowOf(timers, "sweep");
  assert.deepEqual([after.nextRunAt, after.lastFiredKey, after.enabled, after.spec], [schedule.nextRunAt, null, true, schedule.spec], "the schedule does not move");
  assert.deepEqual([after.lastFiredAt, after.lastError, after.updatedAt], [iso(at), null, iso(at)]);
  assert.deepEqual(said(w.ctx, "timer.fired"), ["sweep fired: call 1 (by the operator)"]);
  // The moment that was coming is still coming.
  w.clock.set(local(2026, 0, 15, 9));
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(local(2026, 0, 15, 9)), result: { note: "call 2" } }]);
});

test("runNow runs a timer that is off, and does not turn it on", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "09:00" });
  timers.runNow("sweep");
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.enabled, row.nextRunAt, row.lastFiredAt], [false, null, iso(T0)]);
  assert.equal(calls.length, 1);
  assert.deepEqual(timers.check(), []);
});

test("runNow on an action that returns skipped: the event says nothing was done, and that it was by the operator", (t) => {
  const w = world(t);
  const timers = createTimers(w.ctx);
  timers.register({ id: "sweep", title: "Sweep", spec: { kind: "daily", time: "09:00" }, fire: () => ({ skipped: "a run is going on" }) });
  assert.deepEqual(timers.runNow("sweep"), { id: "sweep", dueAt: null, result: { skipped: "a run is going on" } });
  assert.deepEqual(said(w.ctx, "timer.skipped"), ["sweep fired: nothing done: a run is going on (by the operator)"]);
  assert.deepEqual(said(w.ctx, "timer.fired"), []);
});

test("runNow on an action that throws is refused with its message; the error is on the timer and in the log", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  let failing = true;
  let heard = 0;
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: { kind: "interval", everyMinutes: 15 },
    fire: (action) => {
      addEvent(action.ledger, { at: iso(action.clock()), kind: "sweep.wrote", message: "written before the failure" });
      if (failing) throw new Error("the pipeline file is wrong");
      return { note: "swept" };
    },
  });
  timers.set("sweep", { enabled: true });
  timers.onChange(() => {
    heard += 1;
  });
  w.clock.advance(MINUTE);
  refused(() => timers.runNow("sweep"), 409, "timer sweep failed: the pipeline file is wrong", "a run by hand that failed");
  assert.deepEqual(said(w.ctx, "sweep.wrote"), [], "what the action wrote was undone");
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.lastError, row.lastFiredAt, row.nextRunAt, row.enabled], ["the pipeline file is wrong", iso(T0 + MINUTE), iso(T0 + 15 * MINUTE), true], "the schedule did not move");
  assert.deepEqual(said(w.ctx, "timer.failed"), ["sweep failed: the pipeline file is wrong"]);
  assert.equal(heard, 1, "the ledger changed: the listener is told");
  // A run that goes well clears the error.
  failing = false;
  assert.deepEqual(timers.runNow("sweep").result, { note: "swept" });
  assert.equal(timers.get("sweep")?.lastError, null);
  assert.equal(said(w.ctx, "timer.failed").length, 1);
});

test("runNow on an id that has no action in this process is refused, and nothing is written", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const mine = rig(w.ctx, { kind: "daily", time: "09:00" });
  mine.timers.set("sweep", { enabled: true });
  // A command that registered nothing: it has no action to run.
  const command = createTimers(w.reopen());
  refused(() => command.runNow("sweep"), 409, "timer sweep has no action in this process: fire it from the server, where its definition is registered", "no action here");
  assert.deepEqual([mine.timers.get("sweep")?.lastFiredAt, said(w.ctx, "timer.fired").length], [null, 0]);
});

test("runNow needs no spec: a row a hand made wrong can still be fired, and still cannot be read", (t) => {
  const w = world(t);
  const { timers, calls } = rig(w.ctx, { kind: "daily", time: "09:00" });
  execute(w.ctx.ledger, "UPDATE timers SET kind = 'hourly' WHERE id = 'sweep'", []);
  assert.deepEqual(timers.runNow("sweep").result, { note: "call 1" });
  assert.equal(calls.length, 1);
  refused(() => timers.get("sweep"), "config", `${WRONG_KIND}.${AGAIN}`, "a row that is still wrong");
});
