// The ledger: made new, opened again, refused and held by another (§6.1). The change to write-ahead
// logging, the one lock SQLite does not wait for, has a file of its own.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { addEvent, execute, iso, MIGRATIONS, openLedger, query, queryOne, tx } from "../../src/core/index.ts";
import type { Ledger, Row } from "../../src/core/index.ts";
import { failure } from "./helpers/check.ts";
import { makeTempDir, removeDir } from "./helpers/world.ts";

/** The tables of §6.1, as SQLite lists them. */
const TABLES = ["counters", "events", "job_attempts", "jobs", "queue_state", "runs", "settings", "stages", "timers", "workers"];

/** A folder of the test's own, and the ledgers opened in it: every one is closed before the folder goes. */
function scratch(t: TestContext): { root: string; file: string; open: (options?: { busyTimeoutMs?: number }) => Ledger } {
  const root = makeTempDir("foreman-ledger-");
  const file = join(root, "company", "state", "foreman.db");
  const opened: Ledger[] = [];
  t.after(async () => {
    for (const ledger of opened) ledger.close();
    await removeDir(root);
  });
  return {
    root,
    file,
    open: (options) => {
      const ledger = openLedger(file, options);
      opened.push(ledger);
      return ledger;
    },
  };
}

/** A connection made by hand, where the functions of the ledger are wanted on it. It closes nothing. */
function rawOf(db: DatabaseSync, file: string): Ledger {
  return { file, db, schemaVersion: 0, isOpen: db.isOpen, close: () => undefined };
}

function tables(ledger: Ledger): string[] {
  return query(ledger, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => String(row.name));
}

/** What a reopening must leave as it was: the objects of the file, the column of every table, the version. */
function shape(ledger: Ledger): unknown {
  return {
    version: queryOne(ledger, "PRAGMA user_version"),
    objects: query(ledger, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"),
    columns: tables(ledger).map((name) => [name, query(ledger, `PRAGMA table_info(${name})`)]),
  };
}

function rows(ledger: Ledger): Record<string, Row[]> {
  return Object.fromEntries(tables(ledger).map((name) => [name, query(ledger, `SELECT * FROM ${name}`)]));
}

/** A row in every table but one, as the areas write them: what a reopening gives back as it was. */
function seed(ledger: Ledger): void {
  const at = iso(0);
  tx(ledger, () => {
    execute(ledger, "INSERT INTO counters (name, value) VALUES ('job', 7)");
    execute(ledger, "INSERT INTO queue_state (id, lastKind) VALUES (1, 'tick')");
    execute(ledger, "INSERT INTO settings (key, value, updatedAt) VALUES ('queue', '{\"attempts\":4}', ?)", [at]);
    execute(ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt, owner, heartbeatAt) VALUES ('r-1', 'brief', 'running', 'operator', ?, 4242, ?)", [at, at]);
    execute(ledger, "INSERT INTO stages (runId, name, title, position, kind, status) VALUES ('r-1', 'draft', 'Write the draft', 0, 'job', 'pending')");
    execute(ledger, "INSERT INTO jobs (id, kind, status, role, title, task, writes, origin, runId, stage, createdAt, cancelRequested) VALUES ('j-1', 'tick', 'queued', 'researcher', 'Write the draft', '[]', '[]', 'pipeline', 'r-1', 'draft', ?, 0)", [at]);
    execute(ledger, "INSERT INTO job_attempts (jobId, attempt, worker, startedAt, outcome) VALUES ('j-1', 1, 'ann', ?, 'running')", [at]);
    execute(ledger, "INSERT INTO timers (id, title, kind, enabled, updatedAt) VALUES ('routine', 'Routine', 'daily', 0, ?)", [at]);
    execute(ledger, "INSERT INTO workers (name, lastVisitAt, jobsTaken, stopRequested) VALUES ('ann', ?, 2, 0)", [at]);
    addEvent(ledger, { at, kind: "run.queued", message: "run r-1 queued (operator): brief", runId: "r-1", data: { run: "r-1" } });
  });
}

/** The newest version of the schema: what a new ledger has, and what a ledger of an earlier version comes to. */
const NEWEST = MIGRATIONS[MIGRATIONS.length - 1].version;

test("1. a new ledger: the folder and the file are made, schemaVersion is the newest, 3, the journal mode is wal, and the tables are exactly those of §6.1", (t) => {
  const { root, file, open } = scratch(t);
  assert.equal(existsSync(file), false, "nothing is there before the opening");
  const ledger = open();
  assert.equal(ledger.file, file, "the absolute path of the file");
  assert.equal(relative(root, file).split(sep).join("/"), "company/state/foreman.db");
  assert.ok(statSync(file).size > 0, "the file is there and is not empty");
  assert.equal(ledger.schemaVersion, NEWEST);
  assert.equal(NEWEST, 3);
  assert.equal(ledger.isOpen, true);
  assert.equal(queryOne(ledger, "PRAGMA journal_mode")?.journal_mode, "wal");
  assert.equal(queryOne(ledger, "PRAGMA foreign_keys")?.foreign_keys, 1);
  assert.deepEqual(tables(ledger), TABLES);
  assert.deepEqual(
    query(ledger, "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => row.name),
    ["events_job", "events_run", "jobs_once", "jobs_ready", "jobs_role", "jobs_run"],
    "the six indexes §6.1 names",
  );
});

test("2. opening a ledger again changes nothing: the same tables, the same columns, the same rows", (t) => {
  const { file, open } = scratch(t);
  const first = open();
  seed(first);
  const before = { shape: shape(first), rows: rows(first) };
  first.close();
  assert.equal(first.isOpen, false);
  const again = open();
  assert.equal(again.schemaVersion, NEWEST);
  assert.deepEqual(shape(again), before.shape);
  assert.deepEqual(rows(again), before.rows);
  // A third opening, while the second is still open, changes as little.
  const third = open();
  assert.deepEqual(shape(third), before.shape);
});

test("3. a file whose user_version is higher than the newest migration is refused with the message of §6.1, and nothing is written", (t) => {
  const { file, open } = scratch(t);
  const first = open();
  seed(first);
  const before = { shape: shape(first), rows: rows(first) };
  first.close();
  const newer = new DatabaseSync(file);
  newer.exec("PRAGMA user_version = 9");
  newer.close();

  failure(() => openLedger(file), "ledger.unreadable", "this ledger was written by a newer Foreman (schema 9; this one knows 3)");

  const raw = new DatabaseSync(file);
  assert.equal(raw.prepare("PRAGMA user_version").get()?.user_version, 9, "the version is as the newer Foreman left it");
  // The version put back, the rest is compared: every object, every column and every row as it was.
  raw.exec(`PRAGMA user_version = ${NEWEST}`);
  const ledger = rawOf(raw, file);
  assert.deepEqual(shape(ledger), before.shape);
  assert.deepEqual(rows(ledger), before.rows);
  raw.close();
});

test("4. a file that is not a SQLite database: ledger.unreadable, and the SQLite message", async (t) => {
  const root = makeTempDir("foreman-unreadable-");
  t.after(() => removeDir(root));
  const file = join(root, "state", "foreman.db");
  mkdirSync(dirname(file), { recursive: true });
  const text = "this is not a database: a text file where the ledger should be, and long enough to be looked at";
  writeFileSync(file, text);
  failure(() => openLedger(file), "ledger.unreadable", /file is not a database/);
  assert.equal(readFileSync(file, "utf8"), text, "the file is left as it was");

  // A folder where the file should be.
  failure(() => openLedger(root), "ledger.unreadable", /not a ledger this Foreman can read/);
  // A file where the folder of the file should be.
  writeFileSync(join(root, "blocked"), "a file");
  failure(() => openLedger(join(root, "blocked", "state", "foreman.db")), "ledger.unreadable", /not a ledger this Foreman can read/);

  // An empty file is a ledger that was not made yet: it becomes one.
  writeFileSync(join(root, "empty.db"), "");
  const empty = openLedger(join(root, "empty.db"));
  assert.equal(empty.schemaVersion, NEWEST);
  empty.close();
  // Nothing stayed open over the failures: the folder goes at once, on Windows too.
  await removeDir(root);
});

test("6. a ledger whose write lock is held: openLedger waits busyTimeoutMs and throws ledger.locked with the SQLite message; a plain read is not blocked; with the lock released the opening succeeds at once", async (t) => {
  const { root, file, open } = scratch(t);
  const holder = open();
  execute(holder, "INSERT INTO counters (name, value) VALUES ('job', 5)");
  holder.db.exec("BEGIN IMMEDIATE");

  const started = performance.now();
  failure(() => openLedger(file, { busyTimeoutMs: 300 }), "ledger.locked", /database is locked/);
  const waited = performance.now() - started;
  assert.ok(waited >= 300, `it waited the busy timeout, and waited ${Math.round(waited)} ms`);
  assert.ok(waited < 4000, `it did not wait for ever: ${Math.round(waited)} ms`);

  // A plain read is not blocked, not on the connection that holds the lock and not on another:
  // a connection with no busy timeout at all would be refused at once. It answers, and quickly.
  assert.deepEqual(query(holder, "SELECT value FROM counters WHERE name = 'job'"), [{ value: 5 }]);
  const other = new DatabaseSync(file);
  const readAt = performance.now();
  assert.deepEqual({ ...other.prepare("SELECT value FROM counters WHERE name = 'job'").get() }, { value: 5 });
  assert.ok(performance.now() - readAt < 1000, `the read of another connection did not wait, and took ${Math.round(performance.now() - readAt)} ms`);
  other.close();

  holder.db.exec("ROLLBACK");
  const released = performance.now();
  const second = open({ busyTimeoutMs: 5000 });
  assert.ok(performance.now() - released < 2000, "the opening succeeded at once");
  assert.equal(second.schemaVersion, NEWEST);
  holder.close();
  second.close();
  await removeDir(root);
});

test("5. a ledger written when the newest version was 2 is opened by this Foreman: the missing migration is applied once, and every row is as it was with the new column null", (t) => {
  const { file, open } = scratch(t);
  // A ledger as the Foreman of the version before left it: every migration but the newest, its rows, and its version.
  mkdirSync(dirname(file), { recursive: true });
  const old = new DatabaseSync(file);
  for (const migration of MIGRATIONS.slice(0, -1)) old.exec(migration.sql);
  const asItWas = rawOf(old, file);
  seed(asItWas);
  const before = rows(asItWas);
  old.close();

  const ledger = open();
  assert.equal(ledger.schemaVersion, 3);
  const columns = query(ledger, "PRAGMA table_info(job_attempts)").map((row) => [row.name, row.type, row.dflt_value]);
  assert.deepEqual(columns.at(-1), ["refusals", "TEXT", null], "the migration only adds: a column, at the end, with no default");
  // Every row of every table as it was; the one table that gained a column answers null in it.
  const after = rows(ledger);
  for (const name of TABLES) {
    assert.deepEqual(
      after[name].map((row) => (name === "job_attempts" ? Object.fromEntries(Object.entries(row).filter(([column]) => column !== "refusals")) : row)),
      before[name],
      name,
    );
  }
  assert.deepEqual(after.job_attempts.map((row) => row.refusals), [null]);
  // Opened again: nothing more moves.
  const second = open();
  assert.deepEqual(shape(second), shape(ledger));
});

test("the two files of write-ahead logging belong to the ledger: they go when the last connection closes, and the folder can be removed", (t) => {
  const { root, file, open } = scratch(t);
  const first = open();
  const second = open();
  execute(first, "INSERT INTO counters (name, value) VALUES ('job', 1)");
  assert.deepEqual(readdirSync(dirname(file)).sort(), ["foreman.db", "foreman.db-shm", "foreman.db-wal"]);
  first.close();
  assert.equal(readdirSync(dirname(file)).includes("foreman.db-wal"), true, "one connection is still open");
  second.close();
  assert.deepEqual(readdirSync(dirname(file)), ["foreman.db"]);
  // What one connection wrote is in the file when all are closed.
  const third = open();
  assert.deepEqual(query(third, "SELECT value FROM counters WHERE name = 'job'"), [{ value: 1 }]);
  assert.equal(existsSync(join(root, "company", "state")), true);
});

test("a change on a ledger that another connection holds for longer than the wait throws ledger.locked, and nothing is written", (t) => {
  const { file, open } = scratch(t);
  const holder = open();
  const waiter = open({ busyTimeoutMs: 200 });
  holder.db.exec("BEGIN IMMEDIATE");
  const started = performance.now();
  const error = failure(
    () =>
      tx(waiter, () => {
        execute(waiter, "INSERT INTO counters (name, value) VALUES ('waited', 1)");
        execute(waiter, "INSERT INTO counters (name, value) VALUES ('waited too', 1)");
      }),
    "ledger.locked",
    /database is locked/,
  );
  assert.ok(performance.now() - started >= 200, "it waited the busy timeout");
  assert.match(error.message, /close what holds it/);
  assert.equal(waiter.db.isTransaction, false, "no transaction was left open");
  assert.equal(waiter.isOpen, true, "the ledger itself is still open");
  holder.db.exec("ROLLBACK");
  tx(waiter, () => execute(waiter, "INSERT INTO counters (name, value) VALUES ('waited', 1)"));
  assert.deepEqual(query(holder, "SELECT name FROM counters"), [{ name: "waited" }]);
});
