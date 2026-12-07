// What shows only with more than one process: one new file opened at once (§6.1), ids taken from one
// ledger at once, a process stopped while it holds the write lock, and what the next one then finds.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addEvent, closeCtx, execute, ForemanError, iso, nextId, openCtx, openLedger, query, queryOne, tx } from "../../src/core/index.ts";
import type { Param } from "../../src/core/index.ts";
import { failure, literal } from "./helpers/check.ts";
import { makeTempDir, makeWorld, removeDir, runNode, until } from "./helpers/world.ts";

const LEDGER_MODULE = new URL("../../src/core/ledger.ts", import.meta.url).href;
const CORE_MODULE = new URL("../../src/core/index.ts", import.meta.url).href;

/** A process that opens the ledger, as a worker's command does. */
const OPENER = `
const { openLedger } = await import(process.env.FOREMAN_TEST_LEDGER);
try {
  const ledger = openLedger(process.env.FOREMAN_TEST_FILE);
  const version = ledger.schemaVersion;
  const tables = ledger.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().n;
  ledger.close();
  process.stdout.write(JSON.stringify({ ok: true, version, tables }) + "\\n");
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, code: error.code, message: error.message }) + "\\n");
}
`;

/** A process that takes forty job ids, one transaction each. */
const TAKER = `
const { closeCtx, nextId, openCtx } = await import(process.env.FOREMAN_TEST_CORE);
const ctx = openCtx(process.env.FOREMAN_TEST_ROOT);
const ids = [];
for (let i = 0; i < 40; i += 1) ids.push(nextId(ctx, "job"));
closeCtx(ctx);
process.stdout.write(JSON.stringify(ids) + "\\n");
`;

/** A process that writes, commits, takes the write lock again, writes, says so and stays there until it is stopped. */
const HOLDER = `
const { execute, openLedger } = await import(process.env.FOREMAN_TEST_LEDGER);
const ledger = openLedger(process.env.FOREMAN_TEST_FILE);
execute(ledger, "INSERT INTO counters (name, value) VALUES ('committed', 1)");
ledger.db.exec("BEGIN IMMEDIATE");
execute(ledger, "INSERT INTO counters (name, value) VALUES ('not committed', 1)");
process.stdout.write("held\\n");
setTimeout(() => {}, 60000);
`;

/** Starts Node on `code` with nothing but `env` added to what it has. */
const run = (code: string, env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> =>
  runNode(["--input-type=module", "--eval", code], { env });

const TABLES = ["counters", "events", "job_attempts", "jobs", "queue_state", "runs", "settings", "stages", "timers", "workers"];

test("5. two processes open one new file at once: the migration is applied once, and both succeed", async (t) => {
  const root = makeTempDir("foreman-race-");
  t.after(() => removeDir(root));
  const file = join(root, "deep", "state", "foreman.db");
  const env = { FOREMAN_TEST_FILE: file, FOREMAN_TEST_LEDGER: LEDGER_MODULE };
  // Six are started before any of them runs, so that they arrive at the new file together.
  const answers = await Promise.all(Array.from({ length: 6 }, () => run(OPENER, env)));
  for (const [index, answer] of answers.entries()) {
    assert.equal(answer.err, "", `child ${index} wrote nothing to stderr`);
    assert.deepEqual(JSON.parse(answer.out), { ok: true, version: 1, tables: TABLES.length }, `child ${index} opened the ledger`);
  }
  // The migration creates its tables without "IF NOT EXISTS": had it run a second time, that run would
  // have failed on its first statement, and the child of that run would not have said ok.
  const ledger = openLedger(file);
  assert.equal(ledger.schemaVersion, 1);
  assert.deepEqual(
    query(ledger, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => row.name),
    TABLES,
  );
  ledger.close();
  await removeDir(root);
});

test("12. nextId gives j-1, j-2, … with the prefix of the company; two contexts on one ledger never give one number twice", async (t) => {
  const world = makeWorld({ company: { ids: { job: "task-", run: "run-" } } });
  t.after(() => world.close());
  assert.deepEqual([nextId(world.ctx, "job"), nextId(world.ctx, "job"), nextId(world.ctx, "run")], ["task-1", "task-2", "run-1"]);
  // A second context is what another process is: it reads the counter the first wrote.
  const other = world.reopen();
  assert.deepEqual([nextId(other, "job"), nextId(world.ctx, "job"), nextId(other, "run")], ["task-3", "task-4", "run-2"]);

  // The number of a change that was undone is undone with it, and is given to the next row.
  assert.throws(() =>
    tx(world.ctx.ledger, () => {
      nextId(world.ctx, "job");
      throw new Error("the change is undone");
    }),
  );
  assert.equal(nextId(other, "job"), "task-5");

  // An id taken inside the change of a caller is part of that change.
  assert.equal(tx(world.ctx.ledger, () => nextId(world.ctx, "job")), "task-6");
  assert.deepEqual(query(world.ctx.ledger, "SELECT name, value FROM counters ORDER BY name"), [
    { name: "job", value: 6 },
    { name: "run", value: 2 },
  ]);

  const defaults = makeWorld();
  t.after(() => defaults.close());
  assert.deepEqual([nextId(defaults.ctx, "job"), nextId(defaults.ctx, "run")], ["j-1", "r-1"], "the prefixes of §6.5.3 when the company says none");
});

test("a counter changed by hand is named, and no id is taken from it", async (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  assert.equal(nextId(world.ctx, "job"), "j-1");
  // SQLite counts a text as zero: were the counter not looked at first, the next id would be j-1 again.
  for (const value of ["many", -4, 2.5]) {
    execute(world.ctx.ledger, "UPDATE counters SET value = ? WHERE name = 'job'", [value as Param]);
    const error = failure(() => nextId(world.ctx, "job"), "id.counter", new RegExp(`the counter of the job ids in the ledger holds ${literal(String(value))}, and it must be a whole number from 0 up: set the row "job" of the table counters`));
    assert.ok(error !== undefined);
    assert.equal(queryOne(world.ctx.ledger, "SELECT value FROM counters WHERE name = 'job'")?.value, value, "nothing was written to it");
  }
  execute(world.ctx.ledger, "UPDATE counters SET value = 1 WHERE name = 'job'");
  assert.equal(nextId(world.ctx, "job"), "j-2", "righted, it gives the next number");
});

test("several processes take ids from one ledger at once: no number is given twice, and none is lost", async (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const env = { FOREMAN_TEST_ROOT: world.root, FOREMAN_TEST_CORE: CORE_MODULE };
  const answers = await Promise.all(Array.from({ length: 3 }, () => run(TAKER, env)));
  const ids = answers.flatMap((answer, index) => {
    assert.equal(answer.err, "", `child ${index} wrote nothing to stderr`);
    return JSON.parse(answer.out) as string[];
  });
  assert.equal(ids.length, 120);
  assert.equal(new Set(ids).size, 120, "every id is given once");
  const numbers = ids.map((id) => Number(id.slice("j-".length))).sort((a, b) => a - b);
  assert.deepEqual(numbers, Array.from({ length: 120 }, (_, index) => index + 1), "the numbers are 1 to 120, and none is missing");
  assert.equal(nextId(world.ctx, "job"), "j-121", "the counter stands where the processes left it");
});

test("a process that is stopped while it holds the write lock leaves a ledger the next opens and writes: what it committed is there, and what it had not is not", async (t) => {
  const root = makeTempDir("foreman-stopped-holder-");
  const file = join(root, "state", "foreman.db");
  const first = openLedger(file);
  execute(first, "INSERT INTO counters (name, value) VALUES ('job', 1)");
  first.close();

  const child = spawn(process.execPath, ["--input-type=module", "--eval", HOLDER], {
    env: { ...process.env, FOREMAN_TEST_FILE: file, FOREMAN_TEST_LEDGER: LEDGER_MODULE },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  const gone = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let complained = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    complained += text;
  });
  t.after(async () => {
    // In this order, wherever the test stopped: Windows removes no file that is still open.
    child.kill();
    await gone;
    await removeDir(root);
  });

  // The child says so when it has written, committed, taken the write lock again and written in it.
  let said = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    said += text;
  });
  await until(() => said.includes("held"), "the child to hold the write lock");
  failure(() => openLedger(file, { busyTimeoutMs: 20 }), "ledger.locked", /database is locked/);

  // By its handle, never by a name; what it had not committed dies with it.
  child.kill();
  await gone;
  assert.equal(complained, "", "the child wrote nothing to stderr");

  const after = openLedger(file);
  assert.deepEqual(query(after, "SELECT name, value FROM counters ORDER BY name"), [
    { name: "committed", value: 1 },
    { name: "job", value: 1 },
  ]);
  tx(after, () => execute(after, "INSERT INTO counters (name, value) VALUES ('run', 1)"));
  assert.equal(queryOne(after, "SELECT COUNT(*) AS n FROM counters")?.n, 3, "the next process writes as if nothing had happened");
  after.close();
  await removeDir(root);
  assert.equal(existsSync(root), false, "nothing of the stopped process held a file of the folder");
});

test("13. closeCtx and then removeDir succeed on Windows", async () => {
  const root = makeTempDir("foreman-close-");
  const ctx = openCtx(root, { clock: () => 0 });
  const id = nextId(ctx, "job");
  addEvent(ctx.ledger, { at: iso(0), kind: "job.created", message: `${id} queued: nobody — a title (operator)`, jobId: id });
  closeCtx(ctx);
  assert.equal(ctx.ledger.isOpen, false);
  closeCtx(ctx);
  await removeDir(root);
  assert.equal(existsSync(root), false, "the folder is gone: nothing of the context held a file of it");
});
