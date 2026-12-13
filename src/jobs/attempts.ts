// The attempts of a job as the areas read them, and the refusals the report of an attempt met (§6.11,
// D100). The queue writes `job_attempts`; this reads it, and puts on the row of the attempt that runs
// what its report was refused by, once the acceptance has thrown. A refusal changes nothing that a
// worker, the engine or the page is woken for: the job is as it was, no event is written and no
// listener is told.
import { execute, isRecord, query } from "../core/index.ts";
import type { Ledger } from "../core/index.ts";
import { cut } from "./rows.ts";
import type { AttemptRefusals, AttemptRow, Job, RefusalNote } from "./types.ts";

/** The most refusals an attempt keeps: the last, for the first are the least telling of where the worker stands. */
export const MOST_REFUSALS = 20;
/** The most a refusal says on the row: a worker gets its message in full, and the row keeps its beginning. */
export const REFUSED_CHARS = 2000;

const NONE: AttemptRefusals = { all: 0, last: [] };

/** What the row keeps of the refusals: nothing where it holds none, and nothing where it holds what is no shape the queue wrote. */
function refusalsOf(value: unknown): AttemptRefusals {
  if (typeof value !== "string") return NONE;
  let kept: unknown;
  try {
    kept = JSON.parse(value);
  } catch {
    return NONE;
  }
  if (!isRecord(kept) || typeof kept.all !== "number" || !Array.isArray(kept.last)) return NONE;
  return {
    all: kept.all,
    last: kept.last.flatMap((one) => (isRecord(one) && typeof one.at === "string" && typeof one.message === "string" ? [{ at: one.at, message: one.message }] : [])),
  };
}

/** The attempts of a job, the first first. */
export function attemptsOf(ledger: Ledger, jobId: string): AttemptRow[] {
  const rows = query(ledger, "SELECT attempt, worker, startedAt, endedAt, wallMs, outcome, error, refusals FROM job_attempts WHERE jobId = ? ORDER BY attempt", [jobId]);
  return rows.map((row) => ({
    attempt: Number(row.attempt),
    worker: String(row.worker),
    startedAt: String(row.startedAt),
    endedAt: typeof row.endedAt === "string" ? row.endedAt : null,
    wallMs: typeof row.wallMs === "number" ? row.wallMs : null,
    outcome: row.outcome as AttemptRow["outcome"],
    error: typeof row.error === "string" ? row.error : null,
    refusals: refusalsOf(row.refusals),
  }));
}

/**
 * Puts on the row of the attempt that runs the refusal its report met (§6.2.8). In no transaction of a
 * caller's: it is called once the acceptance has thrown, and what that refused is undone. A job no worker
 * holds keeps nothing — a report that is late keeps nothing, as it keeps no usage (§6.11).
 */
export function keepRefused(ledger: Ledger, job: Job, note: RefusalNote): void {
  const running = attemptsOf(ledger, job.id).find((one) => one.outcome === "running");
  if (running === undefined) return;
  const kept: AttemptRefusals = { all: running.refusals.all + 1, last: [...running.refusals.last, { at: note.at, message: cut(note.message, REFUSED_CHARS) }].slice(-MOST_REFUSALS) };
  execute(ledger, "UPDATE job_attempts SET refusals = ? WHERE jobId = ? AND attempt = ?", [JSON.stringify(kept), job.id, running.attempt]);
}
