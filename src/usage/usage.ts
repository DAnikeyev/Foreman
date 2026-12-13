// The usage of the jobs (§6.11): one row an attempt, with what its job was. This area writes nothing.
// The queue writes `job_attempts` in the transaction of the lease and of the end of the attempt, so a
// row is there when the attempt is and never without it (D40). What is here reads those rows and sums
// them, and nothing here can be in the way of a job: a read is one statement on the write-ahead log
// of the ledger, which waits for no writer and is waited for by none.
//
// A sum is the sum of rows: the rows `usageRows` gives for the same window. So the two can be checked
// against each other, and every breakdown of a summary adds up to its sums.
import { iso, query, Refusal } from "../core/index.ts";
import type { Ctx, Param, Row } from "../core/index.ts";
import { reportedUsage } from "../jobs/index.ts";
import type { AttemptOutcome, JobKind, ReportedUsage } from "../jobs/index.ts";
import type { ReportedSum, UsageByModel, UsageFilter, UsageGroup, UsageRow, UsageSum, UsageSummary } from "./types.ts";

/** A list of the attempts is this long unless a filter says another. */
const LISTED = 500;
/** A summary sums this many days back unless `days` is given. */
const DEFAULT_DAYS = 7;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** The most hours a window can be: a year of days of 24 hours. Past it a window is given in days. The command line holds `--hours` to it (§7.11). */
export const MOST_HOURS = 24 * 366;
/** How many groups each breakdown of a summary holds at the most; the least used are left out. */
const MOST_GROUPS = 50;
/** The furthest back a window can start: the clock writes no moment that is more days from now. */
const MOST_DAYS = 100_000_000;

/**
 * A moment as the ledger keeps it. Moments are compared as text, which orders them in time only
 * while every one has this shape and this length: without its milliseconds, a moment sorts after
 * the whole second it names.
 */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The columns of a usage row: the attempt's own, and what its job gives (§6.11). */
const COLUMNS = [
  "a.jobId AS jobId",
  "j.kind AS kind",
  "j.role AS role",
  "a.worker AS worker",
  "a.attempt AS attempt",
  "j.promptChars AS promptChars",
  "a.startedAt AS startedAt",
  "a.endedAt AS endedAt",
  "a.wallMs AS wallMs",
  "a.outcome AS outcome",
  "a.error AS error",
  "a.reported AS reported",
].join(", ");

// ---- what a filter says ----

/** What narrows the rows, besides how many a list holds. A field that is not there narrows nothing. */
interface Narrow {
  since?: string;
  /** A text, as the types say. Whatever else an untyped caller gave is bound as it is, and keeps nothing. */
  jobId?: Param;
  role?: Param;
  worker?: Param;
  kind?: Param;
}

/** What was given, as a message shows it: a text in quotes, as JSON writes it; anything else as it reads. */
function shown(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

/** A field a filter left out. Null is left out too: it is what a JSON caller sends for nothing. */
function leftOut(value: unknown): boolean {
  return value === undefined || value === null;
}

/** The moment a filter starts at. A moment of another shape is refused: it would order wrongly, and drop attempts without a word. */
function momentOf(value: unknown): string | undefined {
  if (leftOut(value)) return undefined;
  if (typeof value !== "string" || !MOMENT.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Refusal(400, `since must be a moment as the ledger keeps it, YYYY-MM-DDTHH:MM:SS.sssZ (got ${shown(value)})`);
  }
  return value;
}

/**
 * How many rows a list holds: undefined when nothing is said, and otherwise the page for what is not
 * a number. SQLite reads a negative limit as no limit, refuses one that is not whole, and answers a
 * number too large to be exact with a word that names nothing.
 */
function limitOf(value: unknown): number | undefined {
  if (leftOut(value)) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return LISTED;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value)));
}

/**
 * Where the window of a summary starts. `days` counts back from `at`, in days of 24 hours — from now
 * where no `at` is given: the window is a span of time and not days of the calendar, so it means the
 * same in every zone. `since` is the same moment said another way: both are given, the later one
 * keeps, as the narrower.
 */
function windowOf(ctx: Ctx, days: unknown, hours: unknown, since: string | undefined, at?: string): string {
  // A window in hours is not also a window of the seven days: the days are none unless they are given.
  const back = leftOut(days) ? (leftOut(hours) ? DEFAULT_DAYS : 0) : days;
  if (typeof back !== "number" || !Number.isInteger(back) || back < 0 || back > MOST_DAYS) {
    throw new Refusal(400, `days must be a whole number from 0 to ${MOST_DAYS} (got ${shown(days)}): give how many days back the usage is summed`);
  }
  const part = leftOut(hours) ? 0 : hours;
  if (typeof part !== "number" || !Number.isInteger(part) || part < 0 || part > MOST_HOURS) {
    throw new Refusal(400, `hours must be a whole number from 0 to ${MOST_HOURS} (got ${shown(hours)}): give how many hours back the usage is summed`);
  }
  // The clock is read once. Who sums for a moment already read — a digest, made at its `at` — gives it, and what is summed is of one window with the rest.
  const start = iso((at === undefined ? ctx.clock() : Date.parse(at)) - back * DAY_MS - part * HOUR_MS);
  return since === undefined || since < start ? start : since;
}

/** The `WHERE` of a read and its parameters. The column names are this area's own: a value from outside is always a parameter. */
function whereOf(narrow: Narrow): { sql: string; params: Param[] } {
  const clauses: string[] = [];
  const params: Param[] = [];
  // A window keeps what ended in it. An attempt that runs has not ended, so it waits for its end to be counted.
  if (narrow.since !== undefined) {
    clauses.push("a.endedAt IS NOT NULL AND a.endedAt >= ?");
    params.push(narrow.since);
  }
  const equal: [column: string, value: Param | undefined][] = [
    ["a.jobId", narrow.jobId],
    ["j.role", narrow.role],
    ["a.worker", narrow.worker],
    ["j.kind", narrow.kind],
  ];
  for (const [column, value] of equal) {
    if (value === undefined) continue;
    clauses.push(`${column} = ?`);
    params.push(value);
  }
  return { sql: clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`, params };
}

function narrowOf(filter: UsageFilter, since: string | undefined): Narrow {
  return {
    since,
    jobId: leftOut(filter.jobId) ? undefined : filter.jobId,
    role: leftOut(filter.role) ? undefined : filter.role,
    worker: leftOut(filter.worker) ? undefined : filter.worker,
    kind: leftOut(filter.kind) ? undefined : filter.kind,
  };
}

// ---- reading ----

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A row of the join as a usage row. What the queue wrote is given as it is: nothing here is worked out again. */
function toRow(row: Row): UsageRow {
  return {
    jobId: String(row.jobId),
    kind: row.kind as JobKind,
    role: text(row.role),
    worker: String(row.worker),
    attempt: Number(row.attempt),
    promptChars: typeof row.promptChars === "number" ? row.promptChars : null,
    startedAt: String(row.startedAt),
    endedAt: text(row.endedAt),
    wallMs: typeof row.wallMs === "number" ? row.wallMs : null,
    outcome: row.outcome as AttemptOutcome,
    error: text(row.error),
    reported: reportedOf(row.reported),
  };
}

/** What the row keeps of a report, by the shape every report is checked for. A row that holds none, or another shape, reports nothing: a read never fails on what a row holds. */
function reportedOf(value: unknown): ReportedUsage | null {
  if (typeof value !== "string") return null;
  try {
    return reportedUsage(JSON.parse(value));
  } catch {
    return null;
  }
}

/**
 * Every attempt the narrow keeps, newest first, and at most `limit` of them when one is given.
 * One statement, so the rows are one look at the ledger: none of them is from before a change that
 * another of them is from after.
 */
function readRows(ctx: Ctx, narrow: Narrow, limit: number | undefined): UsageRow[] {
  const where = whereOf(narrow);
  // Newest first by when an attempt started. Of one moment: the later attempt of a job, then the
  // greater id, so that two looks give the same order.
  const sql = `SELECT ${COLUMNS} FROM job_attempts a JOIN jobs j ON j.id = a.jobId${where.sql} ORDER BY a.startedAt DESC, a.attempt DESC, a.jobId DESC${
    limit === undefined ? "" : " LIMIT ?"
  }`;
  return query(ctx.ledger, sql, limit === undefined ? where.params : [...where.params, limit]).map(toRow);
}

/** The rows of the attempts, newest first. Throws Refusal (400) for a `since` that is not a moment as the ledger keeps it. */
export function usageRows(ctx: Ctx, filter?: UsageFilter): UsageRow[] {
  const given = filter ?? {};
  return readRows(ctx, narrowOf(given, momentOf(given.since)), limitOf(given.limit) ?? LISTED);
}

// ---- summing ----

/** A report of nothing: every count it must answer is there, and the ones a worker may leave out are null. */
function noReport(): ReportedSum {
  return { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null };
}

/** A sum of nothing. Every outcome is there, at zero: a reader never meets a count that is missing. */
function zeroSum(): UsageSum {
  return { attempts: 0, promptChars: 0, wallMs: 0, byOutcome: { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 0 }, reported: noReport() };
}

/** The counts a worker may leave out. */
const LEFT_OUT = ["cachedTokens", "reasoningTokens", "costUsd"] as const;

/** Puts what one row's worker reported into the reports' own sum. A count nobody gave stays null. */
function addReport(sum: ReportedSum, reported: ReportedUsage): void {
  sum.attempts += 1;
  sum.inputTokens += reported.inputTokens;
  sum.outputTokens += reported.outputTokens;
  for (const field of LEFT_OUT) {
    if (reported[field] !== null) sum[field] = (sum[field] ?? 0) + reported[field];
  }
}

/** Puts one row into a sum: its prompt once, the time of it only when it ended (one that runs has none yet), and what its worker reported apart. */
function add(sum: UsageSum, row: UsageRow): void {
  sum.attempts += 1;
  sum.promptChars += row.promptChars ?? 0;
  sum.wallMs += row.wallMs ?? 0;
  // Counted under the word the ledger has for how it ended: one a later version writes is not lost.
  const counts: Record<string, number> = sum.byOutcome;
  counts[row.outcome] = (counts[row.outcome] ?? 0) + 1;
  if (row.reported !== null) addReport(sum.reported, row.reported);
}

/** Ends a sum of reports: what was added as doubles is given to nine places, which no bill names closer. */
function roundReports(sum: ReportedSum): void {
  if (sum.costUsd !== null) sum.costUsd = Math.round(sum.costUsd * 1e9) / 1e9;
}

/** The most used first: by attempts, then by the characters they cost to read, then by their time. Of one usage, by key, so that the order is always the same. */
function mostUsedFirst(a: UsageGroup, b: UsageGroup): number {
  return b.attempts - a.attempts || b.promptChars - a.promptChars || b.wallMs - a.wallMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** One breakdown of the rows: summed by a key, the most used first, and at most `MOST_GROUPS` of them. A row without a key is in no group of that breakdown. */
function breakdown(rows: UsageRow[], keyOf: (row: UsageRow) => string | null): UsageGroup[] {
  const groups = new Map<string, UsageSum>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    let sum = groups.get(key);
    if (sum === undefined) {
      sum = zeroSum();
      groups.set(key, sum);
    }
    add(sum, row);
  }
  return [...groups]
    .map(([key, sum]) => ({ key, ...sum }))
    .sort(mostUsedFirst)
    .slice(0, MOST_GROUPS);
}

/** One breakdown of the reports: by the model the workers named, the most reported first, and at most `MOST_GROUPS` of them. A row whose worker reported nothing is in no group. */
function byModel(rows: UsageRow[]): UsageByModel[] {
  const groups = new Map<string, ReportedSum>();
  for (const row of rows) {
    if (row.reported === null) continue;
    let sum = groups.get(row.reported.model);
    if (sum === undefined) groups.set(row.reported.model, (sum = noReport()));
    addReport(sum, row.reported);
  }
  const most = [...groups].map(([model, sum]) => ({ model, ...sum }));
  for (const one of most) roundReports(one);
  return most
    .sort((a, b) => b.attempts - a.attempts || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0))
    .slice(0, MOST_GROUPS);
}

/** The local day of a moment, `YYYY-MM-DD`, from the calendar of the machine's zone: the day a report's name has (§2.3). */
function localDay(ms: number): string {
  const date = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Their sums; `days` is 7 unless given, and none of them when `hours` is given; `hours` is added to the days; `at` is the moment the window is measured from, as the ledger keeps it, and now where it is not given. Throws Refusal (400) for a `since` that is not a moment as the ledger keeps it, for a `days` that is not a whole number from 0 to 100000000, and for an `hours` that is not a whole number from 0 to 8784. */
export function usageSummary(ctx: Ctx, filter?: UsageFilter & { days?: number; hours?: number; at?: string }): UsageSummary {
  const given = filter ?? {};
  const since = momentOf(given.since);
  // A sum is never cut by a limit nobody gave: one that stopped at a number of rows would be short
  // of the truth without saying so. A limit that is given narrows the rows, as it narrows a list.
  const rows = readRows(ctx, narrowOf(given, windowOf(ctx, given.days, given.hours, since, given.at)), limitOf(given.limit));
  const total = zeroSum();
  for (const row of rows) add(total, row);
  roundReports(total.reported);
  const groups = (keyOf: (row: UsageRow) => string | null): UsageGroup[] => {
    const made = breakdown(rows, keyOf);
    for (const group of made) roundReports(group.reported);
    return made;
  };
  return {
    ...total,
    byRole: groups((row) => row.role),
    byWorker: groups((row) => row.worker),
    byDay: groups((row) => localDay(Date.parse(row.startedAt))),
    byModel: byModel(rows),
  };
}
