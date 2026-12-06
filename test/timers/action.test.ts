// What becomes of an action that fails, that skips, or that answers with what is not an outcome
// (§6.4.3, steps 4 and 5): an event is written, nothing of what it wrote is kept, the error is on the
// timer, and the moment is spent. A failing action is an event, never a lost timer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import type { FireOutcome, TimerAction } from "../../src/timers/index.ts";
import { MINUTE, QUARTER, T0, eventsOf, rowOf, said, world } from "./helpers/harness.ts";

test("an action that throws after it wrote a row: the row is not there, lastError holds the message, and the moment is spent", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  let failing = true;
  let attempts = 0;
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: QUARTER,
    fire: (action) => {
      attempts += 1;
      addEvent(action.ledger, { at: iso(action.clock()), kind: "sweep.wrote", message: "written by the action before it failed" });
      if (failing) throw new Error("the disk is full");
      return { note: "swept" };
    },
  });
  timers.set("sweep", { enabled: true });
  const due = T0 + 15 * MINUTE;
  w.clock.set(due);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(due), result: { error: "the disk is full" } }]);
  assert.deepEqual(said(w.ctx, "sweep.wrote"), [], "what the action wrote was undone with the savepoint");
  assert.deepEqual(said(w.ctx, "timer.failed"), ["sweep failed: the disk is full"]);
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.lastError, row.lastFiredAt, row.lastFiredKey, row.nextRunAt, row.enabled], ["the disk is full", iso(due), iso(due), iso(due + 15 * MINUTE), true], "the moment is spent");
  // The failure does not get its moment again: the next moment is the next chance.
  assert.deepEqual(timers.check(), []);
  assert.equal(attempts, 1);
  failing = false;
  w.clock.set(due + 15 * MINUTE);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(due + 15 * MINUTE), result: { note: "swept" } }]);
  assert.equal(attempts, 2);
  assert.equal(rowOf(timers, "sweep").lastError, null, "a moment that went well clears the error of before");
  assert.equal(said(w.ctx, "timer.failed").length, 1, "one event for the failure, and none since");
});

test("what is not an Error is kept as its text, and a long error is cut to 500 characters", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  const thrown: unknown[] = ["just a text", new Error("x".repeat(2000))];
  timers.register({ id: "sweep", title: "Sweep", spec: QUARTER, fire: () => { throw thrown.shift(); } });
  timers.set("sweep", { enabled: true });
  w.clock.advance(15 * MINUTE);
  assert.deepEqual(timers.check()[0].result, { error: "just a text" });
  w.clock.advance(15 * MINUTE);
  const result = timers.check()[0].result;
  assert.ok("error" in result);
  assert.deepEqual([result.error.length, result.error.slice(0, 10), result.error.at(-1)], [500, "xxxxxxxxxx", "…"]);
  assert.deepEqual(said(w.ctx, "timer.failed").slice(0, 1), ["sweep failed: just a text"]);
});

test("an action that returns neither a note nor a reason fails its timer, and nothing of what it wrote is kept", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  // The last is a promise: an action is synchronous, and what it will return is not an answer.
  const wrong: unknown[] = [undefined, {}, { note: "" }, { note: " " }, { note: "both", skipped: "at once" }, { skipped: 7 }, Promise.resolve({ note: "later" })];
  timers.register({
    id: "sweep",
    title: "Sweep",
    spec: QUARTER,
    fire: (action) => {
      addEvent(action.ledger, { at: iso(action.clock()), kind: "sweep.wrote", message: "written before a wrong answer" });
      return wrong.shift() as FireOutcome;
    },
  });
  timers.set("sweep", { enabled: true });
  const shown = ["undefined", "{}", '{"note":""}', '{"note":" "}', '{"note":"both","skipped":"at once"}', '{"skipped":7}', "{}"];
  for (const [index, what] of shown.entries()) {
    w.clock.set(T0 + (index + 1) * 15 * MINUTE);
    assert.deepEqual(timers.check()[0].result, { error: `the action returned ${what}, and not { note } or { skipped }` }, `the answer ${what}`);
  }
  assert.deepEqual(said(w.ctx, "sweep.wrote"), []);
  assert.equal(said(w.ctx, "timer.failed").length, 7);
  assert.equal(rowOf(timers, "sweep").enabled, true, "the timer goes on: a wrong action is not a lost timer");
});

test("an action that returns skipped: the event is timer.skipped, and the moment is spent", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const timers = createTimers(w.ctx);
  timers.register({ id: "sweep", title: "Sweep", spec: QUARTER, fire: () => ({ skipped: "a run is going on" }) });
  timers.set("sweep", { enabled: true });
  const due = T0 + 15 * MINUTE;
  w.clock.set(due);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: iso(due), result: { skipped: "a run is going on" } }]);
  assert.deepEqual(eventsOf(w.ctx, "timer.skipped").map((event) => [event.message, event.data]), [["sweep fired: nothing done: a run is going on", { timer: "sweep" }]]);
  assert.deepEqual(said(w.ctx, "timer.fired"), []);
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.nextRunAt, row.lastFiredKey, row.lastError], [iso(due + 15 * MINUTE), iso(due), null], "the moment is spent");
  assert.deepEqual(timers.check(), []);
});

test("a note is kept whole, and cut as an error is when it is long", (t) => {
  const w = world(t);
  w.clock.set(T0);
  let action: TimerAction = () => ({ note: "a note that is long enough to be kept whole" });
  const timers = createTimers(w.ctx);
  timers.register({ id: "sweep", title: "Sweep", spec: QUARTER, fire: (ctx) => action(ctx) });
  timers.set("sweep", { enabled: true });
  w.clock.advance(15 * MINUTE);
  assert.deepEqual(timers.check()[0].result, { note: "a note that is long enough to be kept whole" });
  action = () => ({ note: "n".repeat(700) });
  w.clock.advance(15 * MINUTE);
  const result = timers.check()[0].result;
  assert.ok("note" in result);
  assert.deepEqual([result.note.length, result.note.at(-1)], [500, "…"]);
});
