// The event log: one line for every change, written in the transaction of the change, so that a line
// is there when the change is and never without it. Nothing is removed from the log, so what may
// enter it is looked at first.
import { ForemanError } from "./errors.ts";
import { query, queryOne } from "./ledger.ts";
import type { EventInput, EventRow, Ledger } from "./types.ts";

/** The event kinds of §6.24. */
export const EVENT_KINDS: readonly string[] = [
  "job.created",
  "job.opened",
  "job.leased",
  "job.requeued",
  "job.failed",
  "job.done",
  "job.cancelled",
  "job.parked",
  "job.retried",
  "job.woken",
  "run.queued",
  "run.started",
  "run.continued",
  "run.resumed",
  "run.stage.started",
  "run.stage.done",
  "run.stage.waiting",
  "run.stage.failed",
  "run.stage.rejected",
  "run.stage.cancelled",
  "run.waiting",
  "run.done",
  "run.failed",
  "run.rejected",
  "run.cancelled",
  "run.retried",
  "hook.failed",
  "timer.fired",
  "timer.skipped",
  "timer.failed",
  "timer.changed",
  "settings.changed",
  "app.started",
  "app.stopped",
];

/** One page of the log unless a caller asks for another; the most any call gives. */
const PAGE = 200;
const MOST = 500;
const COLUMNS = "id, at, kind, message, jobId, runId, data";

function limitOf(limit: number | undefined, page: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return page;
  // SQLite reads a negative limit as "no limit", and refuses one that is not whole.
  return Math.min(MOST, Math.max(0, Math.trunc(limit)));
}

/** The data as the log keeps it: JSON text, or null when the event has none. */
function keptData(event: EventInput): string | null {
  if (event.data === undefined) return null;
  let text: string | undefined;
  try {
    text = JSON.stringify(event.data);
  } catch {
    // A value JSON cannot hold, a ring of objects or a big integer: refused below.
  }
  if (text === undefined) {
    throw new ForemanError(
      "event.data",
      `the data of the event "${event.kind}" cannot be kept as JSON: give text, a number, a list, an object, true, false or null`,
    );
  }
  return text;
}

/** Writes one event, in the caller's transaction or alone. Returns its id. */
export function addEvent(ledger: Ledger, event: EventInput): number {
  const parts: [name: "at" | "kind" | "message", word: string][] = [
    ["at", "moment"],
    ["kind", "kind"],
    ["message", "message"],
  ];
  for (const [name, word] of parts) {
    if (typeof event[name] !== "string" || event[name] === "") {
      throw new ForemanError("event.invalid", `an event needs a ${word}, and the event of kind "${String(event.kind)}" has none`);
    }
  }
  // The id comes back in the same statement: no second read could see another process's event.
  const row = queryOne(ledger, `INSERT INTO events (at, kind, message, jobId, runId, data) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`, [
    event.at,
    event.kind,
    event.message,
    event.jobId ?? null,
    event.runId ?? null,
    keptData(event),
  ]);
  const id = Number(row?.id);
  if (!Number.isInteger(id)) throw new ForemanError("event.invalid", `the event "${event.kind}" was written and no id came back`);
  return id;
}

function toEvent(row: Record<string, unknown>): EventRow {
  let data: unknown = null;
  if (typeof row.data === "string") {
    try {
      data = JSON.parse(row.data);
    } catch {
      // Written by hand, and not JSON: it reads as no data.
    }
  }
  return {
    id: Number(row.id),
    at: String(row.at),
    kind: String(row.kind),
    message: String(row.message),
    jobId: typeof row.jobId === "string" ? row.jobId : null,
    runId: typeof row.runId === "string" ? row.runId : null,
    data,
  };
}

export function getEvent(ledger: Ledger, id: number): EventRow | undefined {
  const row = queryOne(ledger, `SELECT ${COLUMNS} FROM events WHERE id = ?`, [id]);
  return row === undefined ? undefined : toEvent(row);
}

/** The newest first. `limit` is 200 unless given, and 500 at the most. */
export function recentEvents(ledger: Ledger, limit?: number): EventRow[] {
  return query(ledger, `SELECT ${COLUMNS} FROM events ORDER BY id DESC LIMIT ?`, [limitOf(limit, PAGE)]).map(toEvent);
}

// A page of the older ones is 200 unless a limit is given.
/** The events older than `beforeId`, newest first. */
export function eventsBefore(ledger: Ledger, beforeId: number, limit?: number): EventRow[] {
  return query(ledger, `SELECT ${COLUMNS} FROM events WHERE id < ? ORDER BY id DESC LIMIT ?`, [beforeId, limitOf(limit, PAGE)]).map(toEvent);
}

// A page is 500 when no limit is given: the engine reads the log behind it in pages of 500, until
// one holds fewer (§6.3), and a smaller page of this call would make it stop before the end.
/** The events newer than `afterId`, oldest first; a page is 500 unless a limit is given, and 500 at the most. */
export function eventsAfter(ledger: Ledger, afterId: number, limit?: number): EventRow[] {
  return query(ledger, `SELECT ${COLUMNS} FROM events WHERE id > ? ORDER BY id LIMIT ?`, [afterId, limitOf(limit, MOST)]).map(toEvent);
}
