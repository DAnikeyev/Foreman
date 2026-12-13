// `foreman digest` (§6.18): one line for a person or for a director. What each needs at a glance was
// spread over the cards and the commands, and a director — a role that reads by a command, in its
// prompt — had no one thing to read. The page's Digest card draws what the same function reads
// (§6.15), so that what the two read cannot disagree.
//
// Nothing here writes. The usage is the usage area's own sum (§7.9), and nothing is summed twice;
// the jobs, the runs and the timers are counted on the ledger, as `status` counts them. The clock is
// read once: everything stands as it stood at that moment, and the usage is summed to it. A count
// that is zero is said, and a list holds its most and says how many there are in all.
import { iso, now, query, queryOne } from "../core/index.ts";
import type { Ctx, Param } from "../core/index.ts";
import type { RunStatus } from "../pipeline/index.ts";
import { MOST_HOURS, usageSummary } from "../usage/index.ts";
import { noMore, whole } from "./args.ts";
import type { Handler } from "./run.ts";
import type { Digest, DigestFailure, DigestRunFailure, DigestTimer, DigestTodo, DigestUsage, DigestWaiting } from "./types.ts";

/** How many hours back a digest covers unless said. */
export const DIGEST_HOURS = 24;
/** How many of a list a digest holds at the most. */
export const MOST_DIGEST = 20;
/** How many of what waits for the operator a digest holds at the most: it is the operator's to answer, and the oldest wait the longest. */
export const MOST_WAITING = 10;
const HOUR_MS = 3_600_000;

/** The statuses of a run (§6.3.1), in their order: a digest says each, at zero when there is none. */
const RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "waiting", "done", "failed", "rejected", "cancelled"];

/** A column as text: what a ledger written by hand holds as null is said as nothing. */
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** How many jobs stand in a status, by role: the most first. A role with none is not named. */
function byRole(ctx: Ctx, status: string): Record<string, number> {
  const counted = query(ctx.ledger, "SELECT role, COUNT(*) AS n FROM jobs WHERE status = ? AND role IS NOT NULL GROUP BY role ORDER BY n DESC, role", [status]);
  return Object.fromEntries(counted.map((row) => [String(row.role), Number(row.n)]));
}

/** How many rows a condition of the ledger holds. */
function count(ctx: Ctx, sql: string, params: Param[]): number {
  return Number(queryOne(ctx.ledger, sql, params)?.n ?? 0);
}

/** How many there are in all, where a list holds its most: the length of the list while it holds them all, and past it a count of the ledger. */
function inAll(ctx: Ctx, sql: string, params: Param[], held: number, most: number): number {
  return held < most ? held : count(ctx, sql, params);
}

/** The to-dos that are open, the oldest first. */
function todos(ctx: Ctx): DigestTodo[] {
  return query(ctx.ledger, "SELECT id, title, createdAt FROM jobs WHERE kind = 'todo' AND status = 'open' ORDER BY createdAt, id LIMIT ?", [MOST_WAITING]).map(
    (row) => ({ id: String(row.id), title: String(row.title), since: text(row.createdAt) }),
  );
}

/** The to-dos that are open, in all. */
const TODOS = "SELECT COUNT(*) AS n FROM jobs WHERE kind = 'todo' AND status = 'open'";

/** The runs that wait at a gate, the one whose stage began first, and so has waited the longest; a run is at one stage at a time. */
function waitingRuns(ctx: Ctx): DigestWaiting[] {
  return query(
    ctx.ledger,
    "SELECT r.id AS id, r.pipeline AS pipeline, MIN(s.startedAt) AS since FROM runs r JOIN stages s ON s.runId = r.id WHERE r.status = 'waiting' AND s.status = 'waiting' GROUP BY r.id ORDER BY since, r.id LIMIT ?",
    [MOST_WAITING],
  ).map((row) => ({ id: String(row.id), pipeline: String(row.pipeline), since: text(row.since) }));
}

/** The runs that wait at a gate, in all. */
const WAITING = "SELECT COUNT(DISTINCT r.id) AS n FROM runs r JOIN stages s ON s.runId = r.id WHERE r.status = 'waiting' AND s.status = 'waiting'";

/** The jobs that failed since a moment, the newest first, each with its last error. */
function failedJobs(ctx: Ctx, since: string): DigestFailure[] {
  return query(ctx.ledger, "SELECT id, title, role, attempts, doneAt, error FROM jobs WHERE status = 'failed' AND doneAt >= ? ORDER BY doneAt DESC, id DESC LIMIT ?", [
    since,
    MOST_DIGEST,
  ]).map((row) => ({ id: String(row.id), title: String(row.title), role: typeof row.role === "string" ? row.role : null, attempts: Number(row.attempts), at: text(row.doneAt), error: text(row.error) }));
}

/** The jobs that failed since a moment, in all. */
const FAILED_JOBS = "SELECT COUNT(*) AS n FROM jobs WHERE status = 'failed' AND doneAt >= ?";

/** The runs that failed or that the operator rejected since a moment, the newest first, each with its last error. */
function failedRuns(ctx: Ctx, since: string): DigestRunFailure[] {
  return query(ctx.ledger, "SELECT id, pipeline, status, endedAt, error FROM runs WHERE status IN ('failed', 'rejected') AND endedAt >= ? ORDER BY endedAt DESC, id DESC LIMIT ?", [
    since,
    MOST_DIGEST,
  ]).map((row) => ({ id: String(row.id), pipeline: String(row.pipeline), status: row.status === "rejected" ? "rejected" : "failed", at: text(row.endedAt), error: text(row.error) }));
}

/** The runs that failed or that the operator rejected since a moment, in all. */
const FAILED_RUNS = "SELECT COUNT(*) AS n FROM runs WHERE status IN ('failed', 'rejected') AND endedAt >= ?";

/** Every run, by status: each status of a run is said, at zero when there is none. */
function runsByStatus(ctx: Ctx): Record<RunStatus, number> {
  const counted = Object.fromEntries(query(ctx.ledger, "SELECT status, COUNT(*) AS n FROM runs GROUP BY status").map((row) => [String(row.status), Number(row.n)]));
  return Object.fromEntries(RUN_STATUSES.map((status) => [status, counted[status] ?? 0])) as Record<RunStatus, number>;
}

/** The timers that are on and whose moment has come, the most overdue first. */
function dueTimers(ctx: Ctx, at: string): DigestTimer[] {
  return query(ctx.ledger, "SELECT id, title, nextRunAt FROM timers WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ? ORDER BY nextRunAt, id LIMIT ?", [
    at,
    MOST_DIGEST,
  ]).map((row) => ({ id: String(row.id), title: String(row.title), dueAt: text(row.nextRunAt) }));
}

/** The timers that are due, in all. */
const DUE = "SELECT COUNT(*) AS n FROM timers WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ?";

/** The usage of the time named, as the usage area sums it from the moment of the digest: in all and by role, measured and reported apart. */
function usageOf(ctx: Ctx, hours: number, at: string): DigestUsage {
  const sum = usageSummary(ctx, { hours, at });
  return {
    measured: {
      attempts: sum.attempts,
      promptChars: sum.promptChars,
      wallMs: sum.wallMs,
      byRole: sum.byRole.map((one) => ({ role: one.key, attempts: one.attempts, promptChars: one.promptChars, wallMs: one.wallMs })),
    },
    // A role is under the reports when its workers reported something: one that reported nothing would be a line of nothing.
    reported: { ...sum.reported, byRole: sum.byRole.filter((one) => one.reported.attempts > 0).map((one) => ({ role: one.key, ...one.reported })) },
    byOutcome: sum.byOutcome,
  };
}

/** The company at this moment, for the last `hours`: what `foreman digest` prints, and what the Digest card draws. Reads the ledger, reads the clock once, and writes nothing. */
export function digestOf(ctx: Ctx, hours: number = DIGEST_HOURS): Digest {
  const at = now(ctx);
  const since = iso(Date.parse(at) - hours * HOUR_MS);
  const failed = { jobs: failedJobs(ctx, since), runs: failedRuns(ctx, since) };
  const waiting = { todos: todos(ctx), runs: waitingRuns(ctx) };
  const timers = dueTimers(ctx, at);
  return {
    at,
    since,
    hours,
    jobs: { queued: byRole(ctx, "queued"), leased: byRole(ctx, "leased"), parked: byRole(ctx, "parked") },
    forYou: {
      ...waiting,
      todosInAll: inAll(ctx, TODOS, [], waiting.todos.length, MOST_WAITING),
      runsInAll: inAll(ctx, WAITING, [], waiting.runs.length, MOST_WAITING),
    },
    failed: {
      ...failed,
      jobsInAll: inAll(ctx, FAILED_JOBS, [since], failed.jobs.length, MOST_DIGEST),
      runsInAll: inAll(ctx, FAILED_RUNS, [since], failed.runs.length, MOST_DIGEST),
    },
    runs: runsByStatus(ctx),
    timers,
    timersInAll: inAll(ctx, DUE, [at], timers.length, MOST_DIGEST),
    usage: usageOf(ctx, hours, at),
  };
}

export const digestCommands: Readonly<Record<string, Handler>> = {
  digest: (scope, args) => {
    noMore(args, 0);
    // The moment is first, then what it names: a program reads the line as it reads the document of the page.
    return { ok: true, ...digestOf(scope.ctx, whole(args, "--hours", 1, MOST_HOURS)) };
  },
};
