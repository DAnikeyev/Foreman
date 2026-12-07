// The pipeline's two tables, `runs` and `stages`: the columns in one place, a row as the areas see it,
// and the statements each transition is made of. What is watched in the tick of a stage. The door
// every change of the pipeline goes through, with the listeners of `onChange`. And what an error says,
// with when a change is looked at again because the ledger was out of reach.
//
// Nothing here opens a transaction of its own but `commit`. A statement runs in the transaction of the
// change that called it, so a run, its stages and the event that says what happened stand or fall
// together (§4, rule 5). Every statement goes through the door of foundation, as a closed ledger and a
// lock are named there.
import { execute, ForemanError, iso, query, queryOne, Refusal, tx } from "../core/index.ts";
import type { Ctx, Ledger, Param, Row } from "../core/index.ts";
import type { Run, RunOrigin, RunStatus, Stage, StageKind, StageStatus } from "./types.ts";

const RUNS = ["id", "pipeline", "status", "origin", "createdAt", "startedAt", "endedAt", "error", "owner", "heartbeatAt", "waitingFor"] as const;
const STAGES = [
  "runId", "name", "title", "position", "kind", "status", "attempts", "limitMinutes", "activeMs", "waitedMs", "startedAt", "endedAt", "error", "log", "jobId",
] as const;
/** Every column, in the order every statement of the area names them. */
const RUN_COLUMNS = RUNS.join(", ");
const STAGE_COLUMNS = STAGES.join(", ");

/** How many runs a list shows when no limit is given (§6.19). */
const LISTED = 50;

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

/** A moment as the ledger keeps it, or null when the row holds nothing of the kind: a row written by hand may hold anything. */
function kept(text: unknown): string | null {
  return typeof text === "string" ? text : null;
}

export function toRun(row: Row): Run {
  return {
    id: String(row.id),
    pipeline: String(row.pipeline),
    status: row.status as RunStatus,
    origin: row.origin as RunOrigin,
    createdAt: String(row.createdAt),
    startedAt: kept(row.startedAt),
    endedAt: kept(row.endedAt),
    error: kept(row.error),
    // A pid the ledger does not keep as a whole number is no process that runs.
    owner: typeof row.owner === "number" && Number.isInteger(row.owner) ? row.owner : null,
    heartbeatAt: kept(row.heartbeatAt),
    waitingFor: kept(row.waitingFor),
  };
}

export function toStage(row: Row): Stage {
  return {
    runId: String(row.runId),
    name: String(row.name),
    title: String(row.title),
    position: Number(row.position),
    kind: row.kind as StageKind,
    status: row.status as StageStatus,
    attempts: Number(row.attempts),
    limitMinutes: typeof row.limitMinutes === "number" ? row.limitMinutes : null,
    activeMs: Number(row.activeMs),
    waitedMs: Number(row.waitedMs),
    startedAt: kept(row.startedAt),
    endedAt: kept(row.endedAt),
    error: kept(row.error),
    log: typeof row.log === "string" ? row.log : "",
    jobId: kept(row.jobId),
  };
}

// ---- reading ----

export function runById(ledger: Ledger, id: string): Run | undefined {
  const row = queryOne(ledger, `SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`, [id]);
  return row === undefined ? undefined : toRun(row);
}

/** The run `id` names, or the refusal that says there is none (§6.3.14). */
export function existingRun(ledger: Ledger, id: string): Run {
  const run = runById(ledger, id);
  if (run === undefined) throw new Refusal(404, `no run ${id}`);
  return run;
}

/** Every run in one of the statuses, the oldest first: by `createdAt`, then by the order they were made. */
export function runsIn(ledger: Ledger, statuses: readonly RunStatus[]): Run[] {
  return query(
    ledger,
    `SELECT ${RUN_COLUMNS} FROM runs WHERE status IN (${statuses.map(() => "?").join(", ")}) ORDER BY createdAt, rowid`,
    [...statuses],
  ).map(toRun);
}

/** The newest first (§6.19). `limit` is 50 unless given. */
export function newestRuns(ledger: Ledger, limit: number | undefined): Run[] {
  const most = limit === undefined ? LISTED : Math.max(0, Math.trunc(limit));
  return query(ledger, `SELECT ${RUN_COLUMNS} FROM runs ORDER BY createdAt DESC, rowid DESC LIMIT ?`, [most]).map(toRun);
}

/** The stages of a run, in the order they run. */
export function stagesIn(ledger: Ledger, runId: string): Stage[] {
  return query(ledger, `SELECT ${STAGE_COLUMNS} FROM stages WHERE runId = ? ORDER BY position`, [runId]).map(toStage);
}

export function stageById(ledger: Ledger, runId: string, name: string): Stage | undefined {
  const row = queryOne(ledger, `SELECT ${STAGE_COLUMNS} FROM stages WHERE runId = ? AND name = ?`, [runId, name]);
  return row === undefined ? undefined : toStage(row);
}

/** The stage `name` of the run, or the refusal that says there is none (§6.3.14). */
export function stageThere(ledger: Ledger, runId: string, name: string): Stage {
  const stage = stageById(ledger, runId, name);
  if (stage === undefined) throw new Refusal(404, `no stage ${name} in run ${runId}`);
  return stage;
}

/** The newest event of the log; 0 when there is none. */
export function newestEventId(ledger: Ledger): number {
  return Number(queryOne(ledger, "SELECT MAX(id) AS id FROM events")?.id ?? 0);
}

// ---- a tick watched ----

/** What the engine looks at in the tick of a `job` stage while the stage waits (§6.3.2). The prompt is not read: a worker reads it when it takes the tick, never a look. */
export interface TickWatch {
  status: string;
  leasedBy: string | null;
  attempts: number;
  error: string | null;
  /** From when a tick in a backoff may be leased. Null when nothing holds it. */
  availableAt: string | null;
}

/**
 * The newest tick of a run's stage: the one the stage waits for, or whose result it takes (§6.3.2).
 * A stage has at most one tick that is open; the ticks of its earlier attempts are older.
 */
export function newestTickId(ledger: Ledger, runId: string, stage: string): string | undefined {
  const row = queryOne(
    ledger,
    "SELECT id FROM jobs WHERE runId = ? AND stage = ? AND kind = 'tick' ORDER BY createdAt DESC, rowid DESC LIMIT 1",
    [runId, stage],
  );
  return row === undefined ? undefined : String(row.id);
}

/** The tick `id` as it stands now; undefined when no job has that id. */
export function watchTick(ledger: Ledger, id: string): TickWatch | undefined {
  const row = queryOne(ledger, "SELECT status, leasedBy, attempts, error, availableAt FROM jobs WHERE id = ?", [id]);
  if (row === undefined) return undefined;
  return {
    status: String(row.status),
    leasedBy: kept(row.leasedBy),
    attempts: Number(row.attempts),
    error: kept(row.error),
    availableAt: kept(row.availableAt),
  };
}

// ---- writing, in the caller's transaction ----

export function insertRun(ledger: Ledger, run: Run): void {
  execute(ledger, `INSERT INTO runs (${RUN_COLUMNS}) VALUES (${RUNS.map(() => "?").join(", ")})`, [
    run.id, run.pipeline, run.status, run.origin, run.createdAt, run.startedAt, run.endedAt, run.error, run.owner, run.heartbeatAt, run.waitingFor,
  ]);
}

export function insertStage(ledger: Ledger, stage: Stage): void {
  execute(ledger, `INSERT INTO stages (${STAGE_COLUMNS}) VALUES (${STAGES.map(() => "?").join(", ")})`, [
    stage.runId, stage.name, stage.title, stage.position, stage.kind, stage.status, stage.attempts, stage.limitMinutes, stage.activeMs, stage.waitedMs,
    stage.startedAt, stage.endedAt, stage.error, stage.log, stage.jobId,
  ]);
}

/** Changes columns of one run. The names are the area's own, never a text from outside. */
export function changeRun(ledger: Ledger, id: string, fields: Record<string, Param>): void {
  const names = Object.keys(fields);
  execute(ledger, `UPDATE runs SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`, [...Object.values(fields), id]);
}

export function changeStage(ledger: Ledger, runId: string, name: string, fields: Record<string, Param>): void {
  const names = Object.keys(fields);
  execute(ledger, `UPDATE stages SET ${names.map((one) => `${one} = ?`).join(", ")} WHERE runId = ? AND name = ?`, [...Object.values(fields), runId, name]);
}

// ---- the door of a change, and the listeners of `onChange` ----

/**
 * How long a change that was made inside the transaction of a caller is waited for. A transaction of
 * the kernel ends before the stack does; one held longer is not waited for any more.
 */
const PATIENCE_MS = 2000;

interface Door {
  readonly listeners: Set<() => void>;
  /** How many changes of the pipeline are open on this call stack. */
  open: number;
}

/** The listeners of each ledger: a change is told to the listeners of the ledger it was made on, and to no other. */
const DOORS = new WeakMap<Ledger, Door>();

function doorOf(ledger: Ledger): Door {
  let door = DOORS.get(ledger);
  if (door === undefined) {
    door = { listeners: new Set(), open: 0 };
    DOORS.set(ledger, door);
  }
  return door;
}

function speak(door: Door): void {
  for (const listener of [...door.listeners]) {
    try {
      listener();
    } catch (error) {
      // The change is committed. A listener that fails cannot undo it, and must not make it look refused.
      process.stderr.write(`a listener of the engine's onChange failed: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}

/** Tells the listeners when nothing can undo the change any more: at once when the ledger is free, and else when the transaction of the caller has ended, if the change is still there. */
function tellWhenCommitted(ledger: Ledger, door: Door, eventId: number): void {
  if (!ledger.db.isTransaction) {
    speak(door);
    return;
  }
  const started = performance.now();
  const look = (): void => {
    if (!ledger.isOpen) return;
    if (ledger.db.isTransaction) {
      if (performance.now() - started < PATIENCE_MS) setImmediate(look);
      return;
    }
    try {
      if (queryOne(ledger, "SELECT id FROM events WHERE id = ?", [eventId]) !== undefined) speak(door);
    } catch {
      // The ledger is out of reach. Nothing is told, and nothing is thrown from a timer.
    }
  };
  queueMicrotask(look);
}

/**
 * Runs a change of the pipeline in one transaction (§4, rule 5): all of it or none of it. The change
 * is given the moment it happens, read once, and writes its event in it (§6.24). The listeners of
 * `onChange` are told once it has committed, and only then: a change that was undone told nobody.
 *
 * Inside the transaction of a caller (the routine starts a run there) the change is joined to it under
 * a savepoint, and the listeners are told when that transaction has ended.
 */
export function commit<T>(ctx: Ctx, change: (now: Moment) => T): T {
  const ledger = ctx.ledger;
  const door = doorOf(ledger);
  // Counted before the change runs: a change made inside another sees that it is the inner one.
  door.open += 1;
  let mark = 0;
  try {
    const value = tx(ledger, () => {
      const done = change(momentOf(ctx));
      // The last line the change wrote stands for the whole of it when the ledger is looked at again.
      if (door.listeners.size > 0) mark = newestEventId(ledger);
      return done;
    });
    // Only the outermost change tells: one made inside another is part of it.
    if (door.open === 1) tellWhenCommitted(ledger, door, mark);
    return value;
  } finally {
    door.open -= 1;
  }
}

/** `Engine.onChange` of this ledger: called after a change of a run or of a stage that succeeded in this process. Returns what removes the listener. */
export function onChange(ctx: Ctx, listener: () => void): () => void {
  const listeners = doorOf(ctx.ledger).listeners;
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ---- what an error says, and when a change is looked at again ----

/** What an error says, as a stage's error and an event line keep it. */
export function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A change that could not be made because the ledger is busy with another process's write, or is
 * closed. Nothing was changed: the engine says it and looks again, and never ends a run over it.
 */
export function transient(error: unknown): boolean {
  return error instanceof ForemanError && (error.code === "ledger.locked" || error.code === "ledger.closed");
}
