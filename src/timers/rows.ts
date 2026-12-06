// The table `timers`: its statements, and a row as the areas see it. A row is read as a spec is read
// from JSON, and its moments as moments, so what a hand changed in the ledger and made wrong is
// refused by a message that says what is wrong and how to set the timer again, as a stored setting is.
import { ConfigError } from "../core/index.ts";
import type { Ctx, Param, Row } from "../core/index.ts";
import { readSpec, shown } from "./spec.ts";
import type { TimerRow, TimerSpec } from "./types.ts";

const COLUMNS = "id, title, kind, everyMinutes, time, weekday, at, enabled, nextRunAt, lastFiredAt, lastFiredKey, lastError, updatedAt";
const KEPT = `SELECT ${COLUMNS} FROM timers`;

export const ONE = `${KEPT} WHERE id = ?`;
/** Every timer, by id. */
export const ALL = `${KEPT} ORDER BY id`;
/** §6.4.3, step 1: on, with a moment, and the moment not after now. The oldest first; by id when two are of one moment. */
export const DUE = `${KEPT} WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ? ORDER BY nextRunAt, id`;

/** Makes the row when there is none: off, with no moment. */
export const MAKE = `INSERT OR IGNORE INTO timers (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?)`;
/** The title is the definition's, so it follows a role that was renamed; the spec is the operator's and stays. */
export const RETITLE = "UPDATE timers SET title = ? WHERE id = ? AND title IS NOT ?";
/** The moment is spent: the schedule moves, and an error of before is cleared. */
export const SPENT = "UPDATE timers SET nextRunAt = ?, enabled = ?, lastFiredAt = ?, lastFiredKey = ?, lastError = NULL, updatedAt = ? WHERE id = ?";
export const ERRORED = "UPDATE timers SET lastError = ?, updatedAt = ? WHERE id = ?";
/** §6.4.6: the spec, the switch and the next moment, in one write. */
export const CHANGED = "UPDATE timers SET kind = ?, everyMinutes = ?, time = ?, weekday = ?, at = ?, enabled = ?, nextRunAt = ?, updatedAt = ? WHERE id = ?";
/** A run by hand: the schedule does not move. */
export const RAN = "UPDATE timers SET lastFiredAt = ?, lastError = NULL, updatedAt = ? WHERE id = ?";
/** A row that cannot be read is turned off, with what is wrong on it. */
export const OFF = "UPDATE timers SET enabled = 0, nextRunAt = NULL, lastFiredAt = ?, lastError = ?, updatedAt = ? WHERE id = ?";

/** The shape of `iso(ms)`: every moment of the ledger has it, and so is compared as text in the right order. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The spec as the table keeps it: a column a field, and null where the kind has none. */
export function columnsOf(spec: TimerSpec): Param[] {
  switch (spec.kind) {
    case "interval":
      return [spec.kind, spec.everyMinutes, null, null, null];
    case "daily":
      return [spec.kind, null, spec.time, null, null];
    case "weekly":
      return [spec.kind, null, spec.time, spec.weekday, null];
    default:
      return [spec.kind, null, null, null, spec.at];
  }
}

/** Whether a value is a moment as the ledger keeps it: `iso(ms)`. */
export function isMoment(value: unknown): value is string {
  return typeof value === "string" && ISO.test(value) && !Number.isNaN(Date.parse(value));
}

/** A column that holds a moment: `iso(ms)`, or null. Throws ConfigError for anything else. */
function moment(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null) return null;
  if (isMoment(value)) return value;
  throw new ConfigError(`the stored timer ${String(row.id)}: ${column} is not a moment (got ${shown(value)})`);
}

/** A row as the areas see it. Throws ConfigError for a row a hand made wrong: the message names the field and the command that sets the timer again. */
export function toRow(ctx: Ctx, row: Row): TimerRow {
  const id = String(row.id);
  // A null is a column the kind does not use, and is left out as a field that was not given.
  const stored = { kind: row.kind, everyMinutes: row.everyMinutes ?? undefined, time: row.time ?? undefined, weekday: row.weekday ?? undefined, at: row.at ?? undefined };
  try {
    return {
      id,
      title: String(row.title),
      spec: readSpec(stored, `the stored timer ${id}`),
      enabled: row.enabled === 1,
      nextRunAt: moment(row, "nextRunAt"),
      lastFiredAt: moment(row, "lastFiredAt"),
      lastFiredKey: moment(row, "lastFiredKey"),
      lastError: typeof row.lastError === "string" ? row.lastError : null,
      updatedAt: moment(row, "updatedAt") ?? "",
    };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    throw new ConfigError(`${error.message}. Set it again with "${ctx.company.cli} timer set ${id} '{ "kind": "daily", "time": "09:00" }'"`);
  }
}
