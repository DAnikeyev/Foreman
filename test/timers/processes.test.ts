// What the never-twice rule promises across processes, seen with real ones: two processes that come
// at one moment, and a process that dies inside the transaction that spends it. Each is started with
// Node itself, without a window and without a shell, and stopped by its handle. The children read
// the clock of the machine, so a moment is made due by that clock: nothing waits for one to come.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import type { TimerSpec } from "../../src/timers/index.ts";
import { until } from "../core/helpers/world.ts";
import type { World } from "../core/helpers/world.ts";
import { CRASHER, RACER, endAll, startNode } from "./helpers/proc.ts";
import type { Child } from "./helpers/proc.ts";
import { MINUTE, rowOf, said, world } from "./helpers/harness.ts";

const INTERVAL: TimerSpec = { kind: "interval", everyMinutes: 15 };

/** A row as a server that stopped left it: on, and due by the clock of the machine, which is the clock the children read. Made so again for every round. */
function leftDue(w: World, id: string, dueMs: number): void {
  execute(
    w.ctx.ledger,
    [
      "INSERT INTO timers (id, title, kind, everyMinutes, time, weekday, at, enabled, nextRunAt, lastFiredAt, lastFiredKey, lastError, updatedAt)",
      "VALUES (?, ?, 'interval', 15, NULL, NULL, NULL, 1, ?, NULL, NULL, NULL, ?)",
      "ON CONFLICT(id) DO UPDATE SET enabled = 1, nextRunAt = excluded.nextRunAt",
    ].join(" "),
    [id, id, iso(dueMs), iso(dueMs)],
  );
}

interface Round {
  round: number;
  /** Whether this process was the first at the moment of the round. */
  first: boolean;
  /** How many times its action ran in all. */
  fired: number;
  done: { id: string; dueAt: string | null; result: unknown }[];
  /** How long its `check` took, in milliseconds. */
  tookMs: number;
}

function read(file: string): Round {
  return JSON.parse(readFileSync(file, "utf8")) as Round;
}

test("two processes at one moment: the second waits at the door while the first holds the lock, and then finds no due row", async (t) => {
  const w = world(t);
  const dir = join(w.root, "race");
  mkdirSync(dir);
  const rounds = 2;
  // Two processes on one ledger. A round: the second says it is at the door; the first calls `check` at the moment,
  // and its action holds the write lock for a second from then; the second calls `check` while it is held.
  // Which is which changes every round.
  const children: Child[] = ["a", "b"].map((name) => startNode([RACER, w.root, dir, name, String(rounds)], w.root));
  try {
    // Both have opened the ledger before any moment is armed: the opening takes the write lock for a moment too.
    await until(() => existsSync(join(dir, "ready.a")) && existsSync(join(dir, "ready.b")), "both processes to have opened the ledger", 20_000);
    let due = "";
    for (let round = 1; round <= rounds; round += 1) {
      const dueMs = Date.now() - round * MINUTE;
      due = iso(dueMs);
      leftDue(w, "race", dueMs);
      writeFileSync(join(dir, `go.${round}`), "");
      await until(() => existsSync(join(dir, `a.${round}`)) && existsSync(join(dir, `b.${round}`)), `round ${round}: both processes to have written what they did`, 20_000);
      const a = read(join(dir, `a.${round}`));
      const b = read(join(dir, `b.${round}`));
      assert.notEqual(a.first, b.first, `round ${round}: one was the first and the other the second`);
      const [first, second] = a.first ? [a, b] : [b, a];
      assert.deepEqual(first.done.map((firing) => [firing.id, firing.dueAt, firing.result]), [["race", due, { note: "race fired 1" }]], `round ${round}: the first fired the moment`);
      assert.deepEqual(second.done, [], `round ${round}: the second, come while the first held the lock, found no due row`);
      assert.ok(second.tookMs >= 500, `round ${round}: the second waited at the door for ${second.tookMs} ms, near the second the first held the lock`);
      assert.equal(first.fired + second.fired, round, `round ${round}: the action ran once in all`);
    }
    const exits = await Promise.all(children.map((child) => child.exited));
    for (const exit of exits) assert.deepEqual([exit.code, exit.err], [0, ""], exit.out);
    assert.equal(said(w.ctx, "timer.fired").length, rounds, "one event a round, in the one log");
    // And the last moment is spent for everybody: a check from here, by the clock of the machine, finds nothing.
    w.clock.set(Date.now());
    const here = createTimers(w.reopen());
    here.register({ id: "race", title: "Race", spec: INTERVAL, fire: () => ({ note: "fired here" }) });
    assert.deepEqual(here.check(), []);
    const row = rowOf(here, "race");
    assert.deepEqual([row.enabled, row.lastFiredKey, row.nextRunAt], [true, due, iso(Date.parse(due) + 15 * MINUTE)]);
  } finally {
    await endAll(children);
  }
});

test("a process stopped inside the transaction leaves neither: what its action wrote is not there, the moment is still due, and it fires once after", async (t) => {
  const w = world(t);
  const dir = join(w.root, "crash");
  mkdirSync(dir);
  const inside = join(dir, "inside-the-action");
  const dueMs = Date.now() - MINUTE;
  leftDue(w, "crash", dueMs);
  const children: Child[] = [startNode([CRASHER, w.root, inside], w.root)];
  try {
    await until(() => existsSync(inside), "the child to be inside its action, with the transaction open");
    // Stopped by its handle, as a process that dies: the transaction it held open is never committed.
    await endAll(children);
    // The next start, by the clock of the machine: the moment is due.
    w.clock.set(Date.now());
    const after = createTimers(w.reopen());
    const fired: string[] = [];
    after.register({ id: "crash", title: "Crash", spec: INTERVAL, fire: () => { fired.push("once"); return { note: "fired after the crash" }; } });
    assert.deepEqual(said(w.ctx, "test.wrote"), [], "what the action wrote before the crash is not there");
    assert.deepEqual([rowOf(after, "crash").enabled, rowOf(after, "crash").nextRunAt, rowOf(after, "crash").lastFiredKey], [true, iso(dueMs), null], "and the schedule has not moved: neither");
    assert.deepEqual(after.check(), [{ id: "crash", dueAt: iso(dueMs), result: { note: "fired after the crash" } }]);
    assert.deepEqual(after.check(), []);
    assert.deepEqual(fired, ["once"]);
  } finally {
    await endAll(children);
  }
});
