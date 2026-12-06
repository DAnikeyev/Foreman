// What the tests of the timers share: a local moment as a test computes it, a world with a clock a
// test moves, a timer whose action counts, and what the event log says. Nothing here waits for a
// real interval: the world's clock is the fake one. The processes of other tests are in proc.ts.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, ForemanError, Refusal, eventsAfter, queryOne } from "../../../src/core/index.ts";
import type { Ctx, EventRow } from "../../../src/core/index.ts";
import { createTimers } from "../../../src/timers/index.ts";
import type { TimerDefinition, TimerRow, TimerSpec, Timers } from "../../../src/timers/index.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A local moment, made with the `Date` constructors from the calendar: a test never writes a zone offset. The month is from 0, as `Date` counts it. */
export function local(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0): number {
  return new Date(year, month, day, hour, minute, second, ms).getTime();
}

/** Eight in the morning of a Thursday. */
export const T0 = local(2026, 0, 15, 8, 0);
export const DAILY: TimerSpec = { kind: "daily", time: "09:00" };
export const QUARTER: TimerSpec = { kind: "interval", everyMinutes: 15 };

export function world(t: TestContext, options?: WorldOptions): World {
  const made = makeWorld(options);
  t.after(() => made.close());
  return made;
}

/** The row of a timer that is there: a test that asks for one that is not went wrong before this line. */
export function rowOf(timers: Timers, id: string): TimerRow {
  const row = timers.get(id);
  assert.ok(row !== undefined, `the timer ${id} is there`);
  return row;
}

/** The row as the ledger keeps it: for a row that cannot be read as a timer. */
export function stored(w: World, id: string): Record<string, unknown> {
  const row = queryOne(w.ctx.ledger, "SELECT enabled, nextRunAt, lastFiredAt, lastFiredKey, lastError FROM timers WHERE id = ?", [id]);
  assert.ok(row !== undefined, `the row ${id} is there`);
  return row;
}

export interface Rig {
  timers: Timers;
  /** The contexts the action was called with: one a firing. */
  calls: Ctx[];
}

/** A timer `sweep` whose action counts its calls and says which one it was. */
export function rig(ctx: Ctx, spec: TimerSpec, id = "sweep", title = "Sweep"): Rig {
  const timers = createTimers(ctx);
  const calls: Ctx[] = [];
  timers.register({ id, title, spec, fire: (action) => { calls.push(action); return { note: `call ${calls.length}` }; } });
  return { timers, calls };
}

/** A timer of an id and a spec, whose action puts that id in a list when it fires. */
export function counting(id: string, spec: TimerSpec, calls: string[]): TimerDefinition {
  return { id, title: id, spec, fire: () => { calls.push(id); return { note: `${id} fired` }; } };
}

/** Every event of one kind, oldest first. A test writes far fewer events than a page of the log holds. */
export function eventsOf(ctx: Ctx, kind: string): EventRow[] {
  return eventsAfter(ctx.ledger, 0).filter((event) => event.kind === kind);
}

/** What the events of one kind say, oldest first. */
export function said(ctx: Ctx, kind: string): string[] {
  return eventsOf(ctx, kind).map((event) => event.message);
}

/** Keeps what the tests' own process writes to stderr, and puts the writer back when the test ends. Returns the lines. */
export function quiet(t: TestContext): string[] {
  const was = console.error;
  const lines: string[] = [];
  console.error = (line: string) => {
    lines.push(line);
  };
  t.after(() => {
    console.error = was;
  });
  return lines;
}

/** A call that throws the error of the contract, `config` or a refusal of its status, with exactly this message. A failure says what was tried. */
export function refused(call: () => unknown, kind: "config" | 400 | 403 | 404 | 409, message: string, tried: string): ForemanError {
  let caught: unknown;
  assert.throws(call, (error: unknown) => {
    caught = error;
    return true;
  }, tried);
  assert.ok(caught instanceof ForemanError, `${tried}: a ForemanError, and not ${String(caught)}`);
  if (kind === "config") assert.ok(caught instanceof ConfigError, `${tried}: a ConfigError`);
  else {
    assert.ok(caught instanceof Refusal, `${tried}: a Refusal, and not ${String(caught)}`);
    assert.equal((caught as Refusal).status, kind, tried);
  }
  assert.equal(caught.message, message, tried);
  return caught;
}
