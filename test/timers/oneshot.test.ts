// A one-shot has one moment (§6.4.1, §6.4.3): it fires once, at it or after it, and turns itself off.
// What passed while nothing ran is caught up as for any timer, once; and no change of the clock, no
// start, gives it a second one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeCtx, execute, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import { HOUR, T0, counting, rig, rowOf, world } from "./helpers/harness.ts";

test("a one-shot turns itself off after it fired, and never fires again", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const at = iso(T0 + HOUR);
  const { timers, calls } = rig(w.ctx, { kind: "one-shot", at });
  timers.set("sweep", { enabled: true });
  assert.equal(rowOf(timers, "sweep").nextRunAt, at);
  w.clock.set(T0 + HOUR);
  assert.deepEqual(timers.check(), [{ id: "sweep", dueAt: at, result: { note: "call 1" } }]);
  const row = rowOf(timers, "sweep");
  assert.deepEqual([row.enabled, row.nextRunAt, row.lastFiredKey, row.spec], [false, null, at, { kind: "one-shot", at }]);
  assert.deepEqual(timers.check(), []);
  // The clock set back behind its moment does not give it a second one.
  w.clock.set(T0);
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 1);
});

test("a one-shot has one moment: a row made due before it fires once, and not again at its moment", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const at = iso(T0 + HOUR);
  const { timers, calls } = rig(w.ctx, { kind: "one-shot", at });
  timers.set("sweep", { enabled: true });
  assert.equal(rowOf(timers, "sweep").nextRunAt, at);
  // By hand in the ledger: made due an hour before its moment.
  execute(w.ctx.ledger, "UPDATE timers SET nextRunAt = ? WHERE id = 'sweep'", [iso(T0)]);
  w.clock.set(T0);
  assert.equal(timers.check().length, 1, "due: it fires");
  assert.deepEqual([rowOf(timers, "sweep").enabled, rowOf(timers, "sweep").nextRunAt], [false, null], "and its one moment is spent");
  // Its own moment comes: nothing. A one-shot fires once.
  w.clock.set(T0 + HOUR);
  assert.deepEqual(timers.check(), []);
  assert.equal(calls.length, 1);
});

test("a one-shot whose moment passed while nothing ran fires once, at the first check after the start", (t) => {
  const w = world(t);
  w.clock.set(T0);
  const at = iso(T0 + HOUR);
  const before = rig(w.ctx, { kind: "one-shot", at });
  before.timers.set("sweep", { enabled: true });
  closeCtx(w.ctx);
  // Three hours went by while nothing ran.
  w.clock.set(T0 + 3 * HOUR);
  const fired: string[] = [];
  const second = w.reopen();
  const after = createTimers(second);
  after.register(counting("sweep", { kind: "one-shot", at }, fired));
  assert.deepEqual(after.check(), [{ id: "sweep", dueAt: at, result: { note: "sweep fired" } }], "for its moment, and once");
  const row = rowOf(after, "sweep");
  assert.deepEqual([row.enabled, row.nextRunAt, row.lastFiredKey, row.lastFiredAt], [false, null, at, iso(T0 + 3 * HOUR)]);
  // It is off: nothing is left to fire, at that moment again or after one start more.
  assert.deepEqual(after.check(), []);
  closeCtx(second);
  const again = createTimers(w.reopen());
  again.register(counting("sweep", { kind: "one-shot", at }, fired));
  assert.deepEqual(again.check(), []);
  assert.deepEqual(fired, ["sweep"]);
});
