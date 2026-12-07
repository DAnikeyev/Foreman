// The change of a file to write-ahead logging is the one lock of the opening that SQLite does not
// wait for: of two processes that make one file at once, one is answered "locked" at once, where
// §6.1 says the second waits. The opening makes that wait itself, and these are its tests. The
// race itself is test 5 of processes.test.ts, which meets the refusal by chance alone.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openLedger, query, queryOne } from "../../src/core/index.ts";
import { toWal } from "../../src/core/ledger.ts";
import type { ForWal } from "../../src/core/ledger.ts";
import { failure } from "./helpers/check.ts";
import { makeTempDir, removeDir, until } from "./helpers/world.ts";

/** A connection in the place of SQLite: it answers "locked" the first `times` it is asked, as SQLite does at once when two processes make one file, and then it does as asked. */
function answeringLocked(times: number): { db: ForWal; asked: () => number } {
  let asked = 0;
  return {
    db: {
      exec: () => {
        asked += 1;
        if (asked <= times) throw Object.assign(new Error("database is locked"), { errcode: 5 });
      },
      prepare: () => ({ get: () => ({ journal_mode: "wal" }) }),
    },
    asked: () => asked,
  };
}

test("the change of a file to write-ahead logging asks again when SQLite answers locked at once, and gives up at the busy timeout", () => {
  const file = join("a-company", "state", "foreman.db");
  const again = answeringLocked(2);
  const started = performance.now();
  toWal(again.db, file, 5000);
  assert.equal(again.asked(), 3, "locked twice, and asked a third time");
  assert.ok(performance.now() - started >= 3, "and it waited between its questions: 1 ms, then 2 ms");

  // The wait is the busy timeout, and no longer: in a wait of 3 ms the first pause of 1 ms fits,
  // and the second pause, of 2 ms, does not.
  const few = answeringLocked(9);
  failure(() => toWal(few.db, file, 3), "ledger.locked", `the ledger file ${file} is held by another process (database is locked): close what holds it, or wait and try again`);
  assert.equal(few.asked(), 2, "asked twice, and then the wait was over");
  const none = answeringLocked(9);
  failure(() => toWal(none.db, file, 0), "ledger.locked", /database is locked/);
  assert.equal(none.asked(), 1, "with no time to wait, the first refusal is the last");

  // Another refusal is no lock: it is not waited for, and it gets out as it is.
  const other: ForWal = {
    exec: () => {
      throw Object.assign(new Error("unable to open database file"), { errcode: 14 });
    },
    prepare: () => ({ get: () => ({ journal_mode: "delete" }) }),
  };
  assert.throws(() => toWal(other, file, 5000), /unable to open database file/);
  // Asked and not granted: the disk said no.
  const kept: ForWal = { exec: () => undefined, prepare: () => ({ get: () => ({ journal_mode: "memory" }) }) };
  assert.throws(() => toWal(kept, file, 5000), /write-ahead logging was refused on this disk, and the file stays in "memory" mode/);
});

/** A file in the mode SQLite starts a file in, with a table in it: one that still has to be changed. */
function rollbackFile(root: string, name: string): string {
  const file = join(root, "company", "state", name);
  mkdirSync(dirname(file), { recursive: true });
  const made = new DatabaseSync(file);
  made.exec("CREATE TABLE t (x)");
  made.close();
  return file;
}

/** A process that keeps a read of the file open for 600 ms, and says when it has it. */
const READER = `
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.env.FOREMAN_TEST_FILE);
db.exec("BEGIN");
db.prepare("SELECT count(*) AS n FROM t").get();
process.stdout.write("reading\\n");
setTimeout(() => { db.exec("COMMIT"); db.close(); }, 600);
`;

test("a file that is being read cannot be changed to write-ahead logging: the opening waits, says locked when its wait is over, and comes through when the reading ends", async (t) => {
  const root = makeTempDir("foreman-wal-");
  const file = rollbackFile(root, "by-hand.db");
  const reader = new DatabaseSync(file);
  let child: ChildProcess | undefined;
  let childClosed: Promise<void> = Promise.resolve();
  t.after(async () => {
    // In this order, wherever the test stopped: Windows removes no file that is still open.
    child?.kill();
    await childClosed;
    reader.close();
    await removeDir(root);
  });
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) AS n FROM t").get();

  const started = performance.now();
  failure(() => openLedger(file, { busyTimeoutMs: 300 }), "ledger.locked", /database is locked/);
  assert.ok(performance.now() - started >= 300, "it waited the busy timeout");
  assert.equal(reader.prepare("PRAGMA journal_mode").get()?.journal_mode, "delete", "and the file was not changed under the reading");

  // The reading ended: the next opening comes through, and the file is the same file.
  reader.exec("COMMIT");
  const opened = openLedger(file, { busyTimeoutMs: 3000 });
  assert.equal(queryOne(opened, "PRAGMA journal_mode")?.journal_mode, "wal");
  assert.deepEqual(query(opened, "SELECT * FROM t"), []);
  opened.close();

  // The reading is another process, and it ends while the opening waits for it.
  const other = rollbackFile(root, "other.db");
  const otherReader = spawn(process.execPath, ["--input-type=module", "--eval", READER], {
    env: { ...process.env, FOREMAN_TEST_FILE: other },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  child = otherReader;
  childClosed = new Promise<void>((resolve) => otherReader.once("close", () => resolve()));
  let said = "";
  let complained = "";
  otherReader.stdout.setEncoding("utf8").on("data", (text: string) => {
    said += text;
  });
  otherReader.stderr.setEncoding("utf8").on("data", (text: string) => {
    complained += text;
  });
  await until(() => said.includes("reading"), "the other process to be reading the file");
  const opening = performance.now();
  const ledger = openLedger(other, { busyTimeoutMs: 5000 });
  const waited = performance.now() - opening;
  assert.ok(waited >= 150, `it waited for the reading to end, and waited ${Math.round(waited)} ms`);
  assert.equal(queryOne(ledger, "PRAGMA journal_mode")?.journal_mode, "wal");
  ledger.close();
  await childClosed;
  assert.equal(complained, "");
});
