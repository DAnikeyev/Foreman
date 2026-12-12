// The queue's tables and every statement the area makes on them: `jobs`, `job_attempts`, and the one
// row of `queue_state` that keeps the fairness rule across processes. With them: the mapping of a row
// to a `Job`, and the listeners of `onChange`. The transitions are in transitions.ts, and each of them
// is made of what is here.
//
// A listener is told after a change has committed, and never of one that was undone: what the page
// shows must be what the ledger holds.
import type { Ctx, Ledger, Param, Row } from "../core/index.ts";
import { execute, iso, query, queryOne, Refusal, tx } from "../core/index.ts";
import type { Job, JobKind, JobOrigin, JobResult, JobStatus, QueueLimits, ReportedUsage } from "./types.ts";
import { dropWatch } from "./watch.ts";

/** A title is cut to this many characters (§6.2.13). */
export const TITLE_CHARS = 200;
/** A reason is cut to this many characters (§6.2.13). */
export const REASON_CHARS = 500;

/** How long a change of the queue waits to be told for a transaction of its caller to end, before it gives up. */
const PATIENCE_MS = 2000;

/** The columns of `jobs`, in the order every statement of the area names them. */
const COLUMNS = [
  "id", "kind", "status", "role", "title", "prompt", "promptChars", "task", "writes", "origin", "parentId", "runId", "stage", "onceKey",
  "createdAt", "availableAt", "leaseUntil", "leasedBy", "attempts", "maxAttempts", "doneAt", "result", "error", "note", "cancelRequested",
] as const;
/** Every column of `jobs`: for the statements that read a job whole. */
export const JOB_COLUMNS = COLUMNS.join(", ");
/** What a list shows of a job: every column but the prompt and the task lines, which a list never carries (§6.19). */
export const VIEW_COLUMNS = COLUMNS.filter((name) => name !== "prompt" && name !== "task").join(", ");

export interface Moment {
  /** Milliseconds since the epoch. */
  ms: number;
  /** The same moment as the ledger keeps it. */
  at: string;
}

/** The moment of a change, read once: every timestamp of one change is the same. */
export function momentOf(ctx: Ctx): Moment {
  const ms = ctx.clock();
  return { ms, at: iso(ms) };
}

/** What every part of the queue is given: the context, the limits in force, and the door every change goes through. */
export interface Core {
  readonly ctx: Ctx;
  /** The limits in force, read whenever one is used (D49). */
  limits(): QueueLimits;
  /** Runs a change in one transaction (§4, rule 5) and tells the listeners of `onChange` once it has committed. */
  commit<T>(change: () => T): T;
  /** Says that the change wrote the event `eventId`. The listeners are told of it when the change has committed. */
  wrote(eventId: number): void;
  /** Leaves something to be done once the change has committed, in the change. A change that is undone leaves nothing done. */
  after(done: () => void): void;
}

/** The door of `onChange` with the three things a part of the queue calls: `commit`, `wrote` and `after` of `Core`. */
export type Signals = Pick<Core, "commit" | "wrote" | "after"> & {
  /** `onChange`. Returns what removes the listener. */
  listen(listener: () => void): () => void;
};

/**
 * The door of `onChange`. A change of the queue is one transaction, and the listeners are told when it
 * has committed: a change that was undone told nobody, and a listener never reads rows that are not
 * there to stay.
 *
 * A change of the queue called inside a transaction of a caller (a cancelled run ends its ticks in the
 * caller's transaction) is told once that transaction has ended, and only if its event is there: a
 * transaction of the kernel ends before the stack does, so the first look is the next microtask.
 */
export function createSignals(ledger: Ledger): Signals {
  const listeners = new Set<() => void>();
  /** How many changes of the queue are open on this call stack. */
  let open = 0;
  /** The newest event the changes that are open wrote; 0 when they wrote none. */
  let newest = 0;

  const tell = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        // The change is committed. A listener that fails cannot undo it, and must not make it look refused.
        process.stderr.write(`a listener of the queue's onChange failed: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
  };

  const tellWhenCommitted = (eventId: number): void => {
    if (!ledger.db.isTransaction) {
      tell();
      return;
    }
    // A transaction of the kernel ends before the stack does, so the first look is a microtask. One a
    // caller holds over awaits is looked at again, turn by turn: nothing is told while it may still be undone.
    const started = performance.now();
    const look = (): void => {
      if (!ledger.isOpen) return;
      if (ledger.db.isTransaction) {
        if (performance.now() - started < PATIENCE_MS) setImmediate(look);
        return;
      }
      try {
        if (queryOne(ledger, "SELECT id FROM events WHERE id = ?", [eventId]) !== undefined) tell();
      } catch {
        // The ledger is out of reach. Nothing is told, and nothing is thrown from a timer.
      }
    };
    queueMicrotask(look);
  };

  /** What the changes that are open leave for when they have committed. What is left looks at the ledger before it acts: the transaction of a caller's may still be undone after the change of the queue was told that it had committed. */
  const later: (() => void)[] = [];

  /** Does what was left when no transaction is open — it is committed then, or it is undone — and says whether all of it is done. */
  const doLeft = (): boolean => {
    if (!ledger.isOpen || later.length === 0) return true;
    if (ledger.db.isTransaction) return false;
    for (const one of later.splice(0)) {
      try {
        one();
      } catch (error) {
        // The change is committed, and what it left is no change: what fails is said, and nothing is made to look refused.
        process.stderr.write(`what a change of the queue left for after it failed: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
    return true;
  };

  /**
   * Does what was left, once no transaction is open. The transaction of a change of the queue is over
   * before its stack is, so then it is done at once. A transaction of a caller's that holds the change
   * is over by the next microtask when it holds no await; one that holds awaits is looked at again,
   * turn by turn, as a listener is.
   */
  const doLater = (): void => {
    if (doLeft()) return;
    const started = performance.now();
    queueMicrotask(() => {
      const look = (): void => {
        if (doLeft() || performance.now() - started >= PATIENCE_MS) return;
        setImmediate(look);
      };
      look();
    });
  };

  return {
    commit<T>(change: () => T): T {
      const before = newest;
      const mark = later.length;
      open += 1;
      let value: T;
      try {
        value = tx(ledger, change);
      } catch (error) {
        open -= 1;
        // Undone: nothing it wrote is there, what it left is not done, and what an outer change wrote before it stays to be told.
        newest = before;
        later.length = mark;
        throw error;
      }
      open -= 1;
      if (open > 0) return value;
      const eventId = newest;
      newest = 0;
      if (eventId !== 0) tellWhenCommitted(eventId);
      if (later.length > 0) doLater();
      return value;
    },
    wrote(eventId) {
      newest = eventId;
      if (open === 0) tellWhenCommitted(eventId);
    },
    after(done) {
      later.push(done);
      if (open === 0) doLater();
    },
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// ---- a row and a job ----

/** A JSON column as it was kept. What was kept badly, or not at all, reads as nothing. */
function kept(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function lines(value: unknown): string[] {
  const parsed = kept(value);
  return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === "string") : [];
}

/** A row of `jobs` as a `Job`. */
export function toJob(row: Row): Job {
  const result = kept(row.result);
  return {
    id: String(row.id),
    kind: row.kind as JobKind,
    status: row.status as JobStatus,
    role: textOf(row.role),
    title: String(row.title),
    prompt: textOf(row.prompt),
    promptChars: typeof row.promptChars === "number" ? row.promptChars : null,
    task: lines(row.task),
    writes: lines(row.writes),
    origin: row.origin as JobOrigin,
    parentId: textOf(row.parentId),
    runId: textOf(row.runId),
    stage: textOf(row.stage),
    onceKey: textOf(row.onceKey),
    createdAt: String(row.createdAt),
    availableAt: textOf(row.availableAt),
    leaseUntil: textOf(row.leaseUntil),
    leasedBy: textOf(row.leasedBy),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.maxAttempts),
    doneAt: textOf(row.doneAt),
    result: typeof result === "object" && result !== null ? (result as JobResult) : null,
    error: textOf(row.error),
    note: textOf(row.note),
    cancelRequested: row.cancelRequested === 1,
  };
}

/** A text as it is kept: no longer than `most` characters. */
export function cut(text: string, most: number): string {
  return text.length > most ? text.slice(0, most) : text;
}

/** A title as it is kept, and as a message shows it: trimmed, and cut (§6.2.13). An empty one is refused. */
export function titleOf(title: string): string {
  const text = typeof title === "string" ? title.trim() : "";
  if (text === "") throw new Refusal(400, "a job needs a title");
  return cut(text, TITLE_CHARS);
}

// ---- reading ----

export function jobById(ledger: Ledger, id: string): Job | undefined {
  const row = queryOne(ledger, `SELECT ${JOB_COLUMNS} FROM jobs WHERE id = ?`, [id]);
  return row === undefined ? undefined : toJob(row);
}

/** The job `id` names, or the refusal that says there is none (§6.2.13). */
export function existing(ledger: Ledger, id: string): Job {
  const job = jobById(ledger, id);
  if (job === undefined) throw new Refusal(404, `no job ${id}`);
  return job;
}

/** Every job that is `leased` and whose lease is not after `at`, the lease that ran out first on top. */
export function leasesRunOut(ledger: Ledger, at: string): Job[] {
  const sql = `SELECT ${JOB_COLUMNS} FROM jobs WHERE status = 'leased' AND leaseUntil IS NOT NULL AND leaseUntil <= ? ORDER BY leaseUntil, id`;
  return query(ledger, sql, [at]).map(toJob);
}

/** What choosing the next job needs of one that is ready. */
export interface ReadyRow {
  id: string;
  kind: JobKind;
  origin: JobOrigin;
  /** The role of the job; null for a to-do, which is never ready (§6.1). */
  role: string | null;
  createdAt: string;
  availableAt: string;
}

/** The jobs that are ready at `at` (§6.2.4): queued, and not before that moment. A to-do is never queued. */
export function readyJobs(ledger: Ledger, role: string | undefined, at: string): ReadyRow[] {
  // Light on purpose: a look reads every ready row, and the prompt of one is read only when it is taken. The role is read for a transport that serves some roles and not others (§6.12).
  const sql = `SELECT id, kind, origin, role, createdAt, availableAt FROM jobs WHERE status = 'queued' AND availableAt IS NOT NULL AND availableAt <= ?${role === undefined ? "" : " AND role = ?"}`;
  return query(ledger, sql, role === undefined ? [at] : [at, role]).map((row) => ({
    id: String(row.id),
    kind: row.kind as JobKind,
    origin: row.origin as JobOrigin,
    role: textOf(row.role) ?? null,
    createdAt: String(row.createdAt),
    availableAt: String(row.availableAt),
  }));
}

/** The moment the attempt that runs started; undefined when no attempt of the job runs. */
export function attemptStart(ledger: Ledger, job: Job): string | undefined {
  const row = queryOne(ledger, "SELECT startedAt FROM job_attempts WHERE jobId = ? AND outcome = 'running'", [job.id]);
  return textOf(row?.startedAt) ?? undefined;
}

// ---- writing, in the caller's transaction ----

/** Writes the row of a job as its caller made it. */
export function insertJob(ledger: Ledger, job: Job): void {
  const values: Param[] = [
    job.id, job.kind, job.status, job.role, job.title, job.prompt, job.promptChars, JSON.stringify(job.task), JSON.stringify(job.writes),
    job.origin, job.parentId, job.runId, job.stage, job.onceKey, job.createdAt, job.availableAt, job.leaseUntil, job.leasedBy, job.attempts,
    job.maxAttempts, job.doneAt, job.result === null ? null : JSON.stringify(job.result), job.error, job.note, job.cancelRequested ? 1 : 0,
  ];
  execute(ledger, `INSERT INTO jobs (${JOB_COLUMNS}) VALUES (${Array(values.length).fill("?").join(", ")})`, values);
}

/** Changes columns of one job. The names are the area's own, never a text from outside. */
export function changeJob(ledger: Ledger, id: string, fields: Record<string, Param>): void {
  const names = Object.keys(fields);
  execute(ledger, `UPDATE jobs SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`, [...Object.values(fields), id]);
}

/** The row of the attempt a lease starts (§6.2.5). */
export function startAttempt(ledger: Ledger, job: Job, worker: string, at: string): void {
  // The count of a job starts again at a retry (§6.2.10), and the table keeps one row a number. So the
  // attempts are numbered on from the last one the job ever made: none is replaced, and none is lost.
  const last = queryOne(ledger, "SELECT MAX(attempt) AS n FROM job_attempts WHERE jobId = ?", [job.id])?.n;
  const attempt = (typeof last === "number" ? last : 0) + 1;
  execute(ledger, "INSERT INTO job_attempts (jobId, attempt, worker, startedAt, outcome) VALUES (?, ?, ?, ?, 'running')", [job.id, attempt, worker, at]);
}

/** How long the attempt that runs took to `endedAt`, in ms; null when no attempt of the job runs. */
export function attemptTime(ledger: Ledger, job: Job, endedAt: string): number | null {
  const startedAt = attemptStart(ledger, job);
  return startedAt === undefined ? null : Date.parse(endedAt) - Date.parse(startedAt);
}

/** Puts on the row of the attempt that runs what its worker reports of its usage (§6.11). In the caller's transaction, before the attempt ends. */
export function keepReported(ledger: Ledger, job: Job, reported: ReportedUsage): void {
  execute(ledger, "UPDATE job_attempts SET reported = ? WHERE jobId = ? AND outcome = 'running'", [JSON.stringify(reported), job.id]);
}

/** Ends the attempt that runs (§6.11): when, how long, and how it ended. In the caller's transaction. */
export function endAttempt(core: Core, job: Job, outcome: string, endedAt: string, wallMs: number | null, error: string | null): void {
  execute(core.ctx.ledger, "UPDATE job_attempts SET endedAt = ?, wallMs = ?, outcome = ?, error = ? WHERE jobId = ? AND outcome = 'running'", [
    endedAt, wallMs, outcome, error, job.id,
  ]);
  // The snapshot of its lease goes once this end has stood in the ledger (§6.2.8): a change that is undone ends no attempt, and the report of the job is held to the snapshot still.
  core.after(() => {
    if (attemptStart(core.ctx.ledger, job) === undefined) dropWatch(core.ctx.paths.watch, job.id);
  });
}

/** The kind leased last, for the fairness rule (§6.2.4): in the ledger, so workers in other processes see it. */
export function keepLastKind(ledger: Ledger, kind: JobKind): void {
  execute(ledger, "INSERT INTO queue_state (id, lastKind) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET lastKind = excluded.lastKind", [kind]);
}

export function lastKind(ledger: Ledger): string | null {
  return textOf(queryOne(ledger, "SELECT lastKind FROM queue_state WHERE id = 1")?.lastKind);
}
