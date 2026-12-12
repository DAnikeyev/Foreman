// What health asks of the ledger: one statement a question, and nothing written. Health owns no table
// (§6.1): runs, stages, timers and workers are read as they are kept, because the areas that write them
// are of the step of health or later, and the roles are read from their file for the same reason. A
// lease that ran out is ended, and a to-do is opened, by the sweep and through the queue alone.
import { isRecord, query, queryOne, readJsonFile } from "../core/index.ts";
import type { Ctx, Ledger, Row } from "../core/index.ts";

const MINUTE = 60_000;

/** `roles.json`, as a message names it. */
export const ROLES_FILE = "company/config/roles.json";

/** A column that holds text; null when it holds nothing else usable. */
function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A count or a sum SQLite gave; 0 when it gave nothing. */
function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A stored moment as milliseconds: null when nothing is there, or when a hand wrote what is no moment. A decision that needs it then says no. */
export function moment(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * A span in whole minutes, cut. The count in a message reaches n when n minutes have passed, and a
 * threshold of n minutes is crossed at that same moment: a message never says n before a finding does.
 */
export function minutes(ms: number): number {
  return Math.floor(ms / MINUTE);
}

// ---- the queue ----

/** A job that is ready, and waits for a worker. */
export interface ReadyJob {
  id: string;
  title: string;
  createdAt: string;
  /** When it became ready: its wait counts from here. */
  availableAt: string;
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order of two ids as a person reads them: `j-2` before `j-10`. Only an order is taken from an id, never a kind (§6.1). */
function byId(a: string, b: string): number {
  const runs = (id: string): (string | number)[] => (id.match(/\d+|\D+/g) ?? []).map((run) => (/^\d+$/.test(run) ? Number(run) : run));
  const one = runs(a);
  const two = runs(b);
  for (let index = 0; index < Math.min(one.length, two.length); index += 1) {
    if (one[index] === two[index]) continue;
    if (typeof one[index] === "number" && typeof two[index] === "number") return Number(one[index]) - Number(two[index]);
    return byText(String(one[index]), String(two[index]));
  }
  return one.length - two.length;
}

/**
 * The order is the queue's own (`oldestReady` of jobs, §6.2.4): by the moment a job became ready, then
 * the oldest. It is kept the same here so that the doctor and the sweep name one job, where health
 * cannot be given a queue.
 */
function waitingLongest(a: ReadyJob, b: ReadyJob): number {
  return byText(a.availableAt, b.availableAt) || byText(a.createdAt, b.createdAt) || byId(a.id, b.id);
}

/** The jobs that are ready at `at` (§6.2.4), the one that has waited longest first. A to-do is never queued, and a job in a backoff is not ready yet. */
export function readyJobs(ledger: Ledger, at: string): ReadyJob[] {
  const rows = query(ledger, "SELECT id, title, createdAt, availableAt FROM jobs WHERE status = 'queued' AND availableAt IS NOT NULL AND availableAt <= ?", [at]);
  return rows
    .map((row): ReadyJob => ({ id: String(row.id), title: String(row.title), createdAt: String(row.createdAt), availableAt: String(row.availableAt) }))
    .sort(waitingLongest);
}

/** How many jobs are with a worker, and how many the operator holds. */
export function held(ledger: Ledger): { leased: number; parked: number } {
  const row = queryOne(ledger, "SELECT COUNT(*) FILTER (WHERE status = 'leased') AS leased, COUNT(*) FILTER (WHERE status = 'parked') AS parked FROM jobs");
  return { leased: count(row?.leased), parked: count(row?.parked) };
}

export interface StuckLease {
  id: string;
  leasedBy: string | null;
  leaseUntil: string;
}

/** The leased job whose lease ran out first among those that ran out before `before` (§6.20, `job.stuck`). */
export function stuckLease(ledger: Ledger, before: string): StuckLease | undefined {
  const row = queryOne(
    ledger,
    "SELECT id, leasedBy, leaseUntil FROM jobs WHERE status = 'leased' AND leaseUntil IS NOT NULL AND leaseUntil < ? ORDER BY leaseUntil, createdAt, rowid LIMIT 1",
    [before],
  );
  if (row === undefined) return undefined;
  return { id: String(row.id), leasedBy: text(row.leasedBy), leaseUntil: String(row.leaseUntil) };
}

export interface LostLease {
  jobId: string;
  title: string;
  worker: string;
  /** How long the worker held the job: the minutes of the lease it did not report in. */
  minutes: number;
}

/** The oldest attempt that ended `lease-expired` at or after `since` (§6.20, `job.lease-lost`). */
export function lostLease(ledger: Ledger, since: string): LostLease | undefined {
  const row = queryOne(
    ledger,
    "SELECT a.jobId, a.worker, a.startedAt, a.endedAt, j.title FROM job_attempts a JOIN jobs j ON j.id = a.jobId WHERE a.outcome = 'lease-expired' AND a.endedAt IS NOT NULL AND a.endedAt >= ? ORDER BY a.endedAt, a.startedAt, a.jobId, a.attempt LIMIT 1",
    [since],
  );
  if (row === undefined) return undefined;
  const started = moment(row.startedAt);
  const ended = moment(row.endedAt);
  // The attempt ended when its lease ran out (§6.2.7), so this is the lease the worker was given.
  return { jobId: String(row.jobId), title: String(row.title), worker: text(row.worker) ?? "nobody", minutes: started !== null && ended !== null ? minutes(ended - started) : 0 };
}

export interface FailedTask {
  id: string;
  title: string;
  attempts: number;
  error: string | null;
}

/** The oldest task that is `failed` (§6.20, `job.failed`). A tick is its run's: a tick that fails for good fails its run, and that is said by `run.failed`. */
export function failedTask(ledger: Ledger): FailedTask | undefined {
  const row = queryOne(ledger, "SELECT id, title, attempts, error FROM jobs WHERE kind = 'task' AND status = 'failed' ORDER BY createdAt, rowid LIMIT 1");
  if (row === undefined) return undefined;
  return { id: String(row.id), title: String(row.title), attempts: count(row.attempts), error: text(row.error) };
}

export interface OpenTodos {
  n: number;
  /** When the oldest of them was opened. */
  oldest: string;
}

/** The to-dos that are open; undefined when there are none. */
export function openTodos(ledger: Ledger): OpenTodos | undefined {
  const row = queryOne(ledger, "SELECT COUNT(*) AS n, MIN(createdAt) AS oldest FROM jobs WHERE kind = 'todo' AND status = 'open'");
  const n = count(row?.n);
  if (row === undefined || n === 0) return undefined;
  return { n, oldest: String(row.oldest) };
}

// ---- the workers ----

/** What the ledger knows of the workers (§6.13): how many came, and when the last one did. */
export function visitors(ledger: Ledger): { known: number; lastVisitAt: string | null } {
  const row = queryOne(ledger, "SELECT COUNT(*) AS known, MAX(lastVisitAt) AS lastVisitAt FROM workers");
  return { known: count(row?.known), lastVisitAt: text(row?.lastVisitAt) };
}

// ---- the runs ----

export interface RunRow {
  id: string;
  pipeline: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  error: string | null;
  /** The pid of the process that follows the run; null when none does. */
  owner: number | null;
  heartbeatAt: string | null;
}

const RUN_COLUMNS = "id, pipeline, status, createdAt, startedAt, error, owner, heartbeatAt";

function toRun(row: Row): RunRow {
  return {
    id: String(row.id),
    pipeline: String(row.pipeline),
    status: String(row.status),
    createdAt: String(row.createdAt),
    startedAt: text(row.startedAt),
    error: text(row.error),
    owner: typeof row.owner === "number" ? row.owner : null,
    heartbeatAt: text(row.heartbeatAt),
  };
}

export function runCounts(ledger: Ledger): { queued: number; running: number; waiting: number } {
  const row = queryOne(
    ledger,
    "SELECT COUNT(*) FILTER (WHERE status = 'queued') AS queued, COUNT(*) FILTER (WHERE status = 'running') AS running, COUNT(*) FILTER (WHERE status = 'waiting') AS waiting FROM runs",
  );
  return { queued: count(row?.queued), running: count(row?.running), waiting: count(row?.waiting) };
}

/** The runs of one status, the oldest first. */
export function runsWithStatus(ledger: Ledger, status: string): RunRow[] {
  return query(ledger, `SELECT ${RUN_COLUMNS} FROM runs WHERE status = ? ORDER BY createdAt, rowid`, [status]).map(toRun);
}

/** The newest run there is, whatever its status. */
export function newestRun(ledger: Ledger): RunRow | undefined {
  const row = queryOne(ledger, `SELECT ${RUN_COLUMNS} FROM runs ORDER BY createdAt DESC, rowid DESC LIMIT 1`);
  return row === undefined ? undefined : toRun(row);
}

export interface StageRow {
  name: string;
  status: string;
  startedAt: string | null;
}

/** The stages of a run, in the order they run. */
export function stagesOf(ledger: Ledger, runId: string): StageRow[] {
  return query(ledger, "SELECT name, status, startedAt FROM stages WHERE runId = ? ORDER BY position", [runId]).map((row) => ({
    name: String(row.name),
    status: String(row.status),
    startedAt: text(row.startedAt),
  }));
}

/** Where a failed run stopped: the stage that failed, else the first of its pipeline, for a run refused at its claim skips every stage (§6.3.11). */
export function failedStageOf(stages: readonly StageRow[]): StageRow | undefined {
  return stages.find((stage) => stage.status === "failed") ?? stages[0];
}

/** The gate a waiting run waits at (§6.3.8). */
export function waitingStageOf(stages: readonly StageRow[]): StageRow | undefined {
  return stages.find((stage) => stage.status === "waiting");
}

// ---- the timers ----

/** How many timers are due now (§6.4.3), and how many carry an error. */
export function timerCounts(ledger: Ledger, at: string): { due: number; errored: number } {
  const row = queryOne(
    ledger,
    "SELECT COUNT(*) FILTER (WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ?) AS due, COUNT(*) FILTER (WHERE lastError IS NOT NULL) AS errored FROM timers",
    [at],
  );
  return { due: count(row?.due), errored: count(row?.errored) };
}

export interface ErroredTimer {
  id: string;
  /** When it fired and failed: `lastFiredAt`, which every road that writes an error writes with it. */
  failedAt: string;
  error: string;
}

/** The timer whose failure is the oldest (§6.20, `timer.error`). */
export function erroredTimer(ledger: Ledger): ErroredTimer | undefined {
  const row = queryOne(
    ledger,
    "SELECT id, lastFiredAt, updatedAt, lastError FROM timers WHERE lastError IS NOT NULL ORDER BY COALESCE(lastFiredAt, updatedAt), id LIMIT 1",
  );
  if (row === undefined) return undefined;
  return { id: String(row.id), failedAt: text(row.lastFiredAt) ?? text(row.updatedAt) ?? "", error: text(row.lastError) ?? "" };
}

// ---- the roles ----

/** A role of `roles.json` as health needs it: its id, and the transport it names — null where it names none (§6.12). */
export interface RoleTransport {
  id: string;
  transport: string | null;
}

/**
 * The roles of `roles.json` with the transport each names, in the order of the file. Only that is
 * read: whether the file is right is for its reader to say (`ConfigReader`), and the area of roles is
 * not health's to call. Throws ConfigError when the file holds no JSON.
 */
export function roleTransports(ctx: Ctx): RoleTransport[] {
  const raw = readJsonFile(ctx.paths.roles, ROLES_FILE);
  if (!isRecord(raw) || !Array.isArray(raw.roles)) return [];
  return raw.roles.flatMap((entry: unknown) =>
    isRecord(entry) && typeof entry.id === "string" ? [{ id: entry.id, transport: typeof entry.transport === "string" ? entry.transport : null }] : [],
  );
}

/** The ids of the roles of `roles.json`, in the order of the file. */
export function roleIds(ctx: Ctx): string[] {
  return roleTransports(ctx).map((role) => role.id);
}
