// The one SQLite file every area writes through. Two kinds of process share it at once, the server
// and a worker's command, so it needs three things: write-ahead logging, a wait for the other's
// lock that holds from the very first statement, and one transaction for a change that must not tear.
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ForemanError } from "./errors.ts";
import { MIGRATIONS } from "./migrations.ts";
import type { Ledger, Param, Row } from "./types.ts";

type Db = Ledger["db"];

/** How long a statement waits for the lock another process holds before it is refused. */
const BUSY_TIMEOUT_MS = 5000;
/** SQLite's own number for "another connection holds what this one wants". */
const SQLITE_BUSY = 5;

let savepoints = 0;

/** The mark under which the change of one `tx` runs. It is live once `tx` threw because the change returned a promise. */
interface Mark {
  live?: boolean;
}

/**
 * A change that returned a promise runs on after `tx` has thrown, and nothing can stop it. The
 * change runs under a mark of its own, which everything it goes on to run carries: once the mark is
 * live, nothing is run on the ledger from under it, so no write of that change lands outside a
 * transaction. Everybody else uses the ledger as before.
 */
const stray = new AsyncLocalStorage<Mark>();

/** The result code SQLite gave an error, without the bits that only say where it happened. */
function sqliteCode(error: unknown): number | undefined {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" ? code & 0xff : undefined;
}

function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function locked(file: string, error: unknown): ForemanError {
  return new ForemanError(
    "ledger.locked",
    `the ledger file ${file} is held by another process (${said(error)}): close what holds it, or wait and try again`,
  );
}

function unreadable(file: string, error: unknown): ForemanError {
  return new ForemanError(
    "ledger.unreadable",
    `the ledger file ${file} is not a ledger this Foreman can read (${said(error)}): check that it is a SQLite file, and that this user may read its folder and write in it`,
  );
}

function versionOf(db: Db): number {
  return Number(db.prepare("PRAGMA user_version").get()?.user_version);
}

/** Stops the thread for some milliseconds. The kernel is synchronous, and so is the wait inside SQLite. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** What the change of the journal mode needs of a connection. A test stands in for SQLite with it. */
export interface ForWal {
  exec(sql: string): void;
  prepare(sql: string): { get(): unknown };
}

/**
 * Sets write-ahead logging. SQLite's busy handler does not cover every refusal of this one
 * statement: of two processes that make the same new file at once, one is answered "locked" at
 * once, where §6.1 says that the second waits. So the wait for that refusal is made here, as long
 * as the busy timeout; then the file is said to be locked as at any other statement.
 */
export function toWal(db: ForWal, file: string, timeout: number): void {
  const started = performance.now();
  for (let wait = 1; ; wait = Math.min(wait * 2, 25)) {
    try {
      db.exec("PRAGMA journal_mode = WAL");
      break;
    } catch (error) {
      // Another refusal is no lock: it is not waited for, and it gets out as it is.
      if (sqliteCode(error) !== SQLITE_BUSY) throw error;
      const spent = performance.now() - started;
      if (spent + wait > timeout) throw locked(file, error);
      pause(wait);
    }
  }
  const mode = (db.prepare("PRAGMA journal_mode").get() as { journal_mode?: unknown } | undefined)?.journal_mode;
  if (mode !== "wal") throw new Error(`write-ahead logging was refused on this disk, and the file stays in "${String(mode)}" mode`);
}

/** Opens the file, sets its two pragmas, and applies what migrations are missing. The connection is closed again when anything in here fails. */
function connect(file: string, timeout: number): Db {
  // The wait is set before the file is touched, so the first statement already waits for a process
  // that is making this very ledger at this very moment.
  const db = new DatabaseSync(file, { timeout });
  try {
    toWal(db, file, timeout);
    db.exec("PRAGMA foreign_keys = ON");
    // The write lock is taken before the version is read: of two processes that open one new file
    // at once, the second finds the work of the first committed, and never does it a second time.
    db.exec("BEGIN IMMEDIATE");
    const found = versionOf(db);
    const known = MIGRATIONS[MIGRATIONS.length - 1].version;
    if (found > known) {
      throw new ForemanError("ledger.unreadable", `this ledger was written by a newer Foreman (schema ${found}; this one knows ${known})`);
    }
    for (const migration of MIGRATIONS) {
      if (migration.version > found) db.exec(migration.sql);
    }
    db.exec("COMMIT");
    return db;
  } catch (error) {
    try {
      if (db.isTransaction) db.exec("ROLLBACK");
    } catch {
      // The transaction is already gone. The error of the opening is the one to get out.
    }
    try {
      db.close();
    } catch {
      // Nothing can be left open over a failed opening: Windows would keep the file.
    }
    throw error;
  }
}

/** Opens or creates a ledger, sets its pragmas and applies, in one `BEGIN IMMEDIATE` transaction, the migrations that are missing. Throws ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openLedger(file: string, options?: { busyTimeoutMs?: number }): Ledger {
  const absolute = resolve(file);
  try {
    mkdirSync(dirname(absolute), { recursive: true });
  } catch (error) {
    throw unreadable(absolute, error);
  }
  let db: Db;
  try {
    db = connect(absolute, options?.busyTimeoutMs ?? BUSY_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof ForemanError) throw error;
    throw sqliteCode(error) === SQLITE_BUSY ? locked(absolute, error) : unreadable(absolute, error);
  }
  return {
    file: absolute,
    db,
    schemaVersion: versionOf(db),
    get isOpen(): boolean {
      return db.isOpen;
    },
    close(): void {
      // A second call does nothing: a test closes what it opened, and closes it again to be sure.
      if (db.isOpen) db.close();
    },
  };
}

/** Runs one step of the ledger on a connection that is open. A closed ledger is named, and so is a ledger another process holds for longer than the wait. */
function step<T>(ledger: Ledger, work: (db: Db) => T): T {
  // From under the mark of a change that returned a promise: it runs on after its tx threw.
  if (stray.getStore()?.live === true) {
    throw new ForemanError(
      "ledger.promise",
      "a change that returned a promise runs on after its tx threw, and nothing is run from it: make the change synchronous, so that every write of it stands inside its transaction",
    );
  }
  if (!ledger.db.isOpen) {
    throw new ForemanError("ledger.closed", `the ledger ${ledger.file} is closed: open it again before you use it`);
  }
  try {
    return work(ledger.db);
  } catch (error) {
    throw sqliteCode(error) === SQLITE_BUSY ? locked(ledger.file, error) : error;
  }
}

/** node:sqlite binds no boolean, and a number that is not finite it would keep as null without a word. */
function checkParams(sql: string, params: Param[]): void {
  params.forEach((value, index) => {
    const place = `parameter ${index + 1} of the statement "${sql}"`;
    if (typeof value === "boolean") {
      throw new ForemanError("ledger.boolean", `${place} is ${value}: SQLite binds no boolean, so give 1 or 0`);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new ForemanError("ledger.param", `${place} is ${value}, which SQLite would keep as null: give a finite number`);
    }
    if (value !== null && typeof value !== "string" && typeof value !== "number") {
      throw new ForemanError("ledger.param", `${place} cannot be bound (${String(value)}): give text, a number or null, and JSON for anything larger`);
    }
  });
}

/** Undoes a change that threw: the whole transaction when it is the outer one, and only itself when it is inside another. */
function undo(db: Db, savepoint: string | null): void {
  try {
    if (!db.isTransaction) return;
    if (savepoint === null) {
      db.exec("ROLLBACK");
    } else {
      // Rolled back to, a savepoint is still there: it is released as well, and leaves nothing.
      db.exec(`ROLLBACK TO ${savepoint}`);
      db.exec(`RELEASE ${savepoint}`);
    }
  } catch {
    // The error of the change is the one to get out, not one of the undoing.
  }
}

function refusePromise(mark: Mark, value: unknown): void {
  const then = typeof value === "object" && value !== null ? (value as { then?: unknown }).then : undefined;
  if (typeof then !== "function") return;
  // The change runs on after it returned, and nothing here can stop it. Its rejection is spent
  // here, so that what gets out is this error and not a later one that nobody awaits.
  mark.live = true;
  void Promise.resolve(value).catch(() => undefined);
  throw new ForemanError(
    "ledger.promise",
    "the change given to tx returned a promise: tx never waits, so make the change synchronous, and return its value and not a promise of it",
  );
}

/** Runs a change, all of it or none of it. Alone, it is one transaction: when the change throws, all of it is undone. Inside an open transaction it runs the change under a savepoint: released when the change returns, rolled back to when the change throws, so an inner failure undoes the inner change alone. A change that returns a promise throws. */
export function tx<T>(ledger: Ledger, change: () => T): T {
  const db = step(ledger, (open) => open);
  // A name nobody else uses: the change may open savepoints of its own.
  const savepoint = db.isTransaction ? `foreman_${(savepoints += 1)}` : null;
  const mark: Mark = {};
  try {
    db.exec(savepoint === null ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
    const value = stray.run(mark, change);
    refusePromise(mark, value);
    db.exec(savepoint === null ? "COMMIT" : `RELEASE ${savepoint}`);
    return value;
  } catch (error) {
    undo(db, savepoint);
    throw sqliteCode(error) === SQLITE_BUSY ? locked(ledger.file, error) : error;
  }
}

export function query(ledger: Ledger, sql: string, params?: Param[]): Row[] {
  const given = params ?? [];
  checkParams(sql, given);
  return step(ledger, (db) => db.prepare(sql).all(...given).map((row) => ({ ...row })));
}

export function queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined {
  const given = params ?? [];
  checkParams(sql, given);
  return step(ledger, (db) => {
    const row = db.prepare(sql).get(...given);
    return row === undefined ? undefined : { ...row };
  });
}

/** Runs one statement and returns how many rows changed. A boolean parameter throws ForemanError ("ledger.boolean"). */
export function execute(ledger: Ledger, sql: string, params?: Param[]): number {
  const given = params ?? [];
  checkParams(sql, given);
  return step(ledger, (db) => Number(db.prepare(sql).run(...given).changes));
}
