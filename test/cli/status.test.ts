// What the operator reads to know how the company is (§6.11, §6.20, §6.21, §6.24): `usage`, `events`,
// `status` and `doctor`. Health is one function, and a command gives it what it cannot read itself; the
// port comes from the launcher's probe, never asked by the command on its own.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { eventsBefore, execute, ForemanError, recentEvents } from "../../src/core/index.ts";
import { usageSummary } from "../../src/usage/index.ts";
import { freePort } from "../core/helpers/world.ts";
import { codesOf, MINUTE, rig } from "./helpers/rig.ts";
import type { Line, Rig, Run } from "./helpers/rig.ts";

interface Finding {
  code: string;
  severity: string;
  message: string;
  fix: string;
}

/** The ledger of the company, where the context of a rig opened it. */
function ledgerFile(r: Rig): string {
  return r.file("company/state/foreman.db");
}

/** The one finding of a doctor's line with this code. A test that asks for it went wrong before this line if it is not there, or there twice. */
function findingOf(line: Line, code: string): Finding {
  const found = (line.findings as Finding[]).filter((one) => one.code === code);
  assert.equal(found.length, 1, `one finding ${code}, and not ${found.length}: ${codesOf(line).join(", ")}`);
  return found[0];
}

/** Says that a doctor's line has the shape of §6.18: no `command` and no `error`, for nothing went wrong with the command. */
function shaped(run: Run): void {
  assert.deepEqual(Object.keys(run.line).sort(), ["findings", "ok", "status"]);
  for (const one of run.line.findings as Finding[]) {
    assert.deepEqual(Object.keys(one).sort(), ["code", "fix", "message", "severity"]);
  }
}

test("16. usage sums the attempts, of one job alone with --job; events lists the log, the newest first, and the ones older than --before", async (t) => {
  const r = rig(t);
  const first = r.task();
  const second = r.task();
  // Three attempts over two jobs and three workers: one failed, one done, one running.
  await r.run("tick", "next", "--as", "ann");
  await r.run("tick", "done", first.id, "--fail", "no time");
  await r.run("tick", "next", "--as", "ben");
  r.write(second.writes[0], "# Report\n\nDone.\n");
  await r.run("tick", "done", second.id, "--ok", second.writes[0]);
  execute(r.world.ctx.ledger, "UPDATE jobs SET availableAt = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), first.id]);
  await r.run("tick", "next", "--as", "cy");

  // The same sum the usage area makes of the same rows.
  const usage = await r.run("usage");
  assert.deepEqual(usage.line, { ok: true, usage: usageSummary(r.world.ctx) });
  const sum = usage.line.usage as { attempts: number; byOutcome: Record<string, number>; byWorker: { key: string }[] };
  // Two attempts ended; the third runs, and is counted when it ends (§6.11).
  assert.deepEqual([sum.attempts, sum.byOutcome], [2, { running: 0, done: 1, failed: 1, "lease-expired": 0, cancelled: 0 }]);
  assert.deepEqual(sum.byWorker.map((one) => one.key).sort(), ["ann", "ben"], "a group for each worker that ended an attempt");
  // One job alone, one worker, one role; and a window that holds nothing.
  assert.equal(((await r.run("usage", "--job", first.id)).line.usage as { attempts: number }).attempts, 1);
  assert.equal(((await r.run("usage", "--worker", "cy")).line.usage as { attempts: number }).attempts, 0);
  assert.equal(((await r.run("usage", "--role", "editor")).line.usage as { attempts: number }).attempts, 0);
  assert.equal(((await r.run("usage", "--days", "0")).line.usage as { attempts: number }).attempts, 0, "nothing ended from now on");
  assert.equal((await r.run("usage", "--days", "x")).line.error, '--days must be a whole number (got "x")');

  const events = await r.run("events");
  assert.deepEqual(events.line, { ok: true, events: recentEvents(r.world.ctx.ledger) });
  const all = events.line.events as { id: number; kind: string }[];
  assert.deepEqual(
    all.slice(0, 5).map((one) => one.kind),
    ["job.leased", "job.done", "job.leased", "job.requeued", "job.leased"],
    "the newest first: what the three reports and the three leases wrote",
  );
  const few = await r.run("events", "--limit", "3");
  assert.deepEqual(few.line, { ok: true, events: all.slice(0, 3) });
  const older = await r.run("events", "--before", String(all[2].id), "--limit", "2");
  assert.deepEqual(older.line, { ok: true, events: eventsBefore(r.world.ctx.ledger, all[2].id, 2) });
  assert.deepEqual((older.line.events as { id: number }[]).map((one) => one.id), [all[3].id, all[4].id]);
  assert.equal((await r.run("events", "--limit", "0")).line.error, '--limit must be a whole number from 1 up (got "0")');
});

test("17. status with no server: running is false, the address null, and the counts are the ledger's; with a server that answers, running is true and app is what it said", async (t) => {
  const r = rig(t);
  // What waits: two tasks queued, one with a worker, one parked, one to-do. Among the runs: one queued, one going on and one waiting.
  const held = r.task();
  r.task();
  r.task();
  const parked = r.task();
  r.todo();
  assert.equal(((await r.run("tick", "next", "--as", "ann")).line.job as { id: string }).id, held.id);
  assert.equal(((await r.run("job", "park", parked.id)).line.job as { status: string }).status, "parked");
  r.waiting();
  await r.run("run", "start");
  // A run that goes on: claimed by a server whose process is this one, its heartbeat fresh.
  const going = ((await r.run("run", "start", "--pipeline", "release")).line.run as { id: string }).id;
  const at = new Date().toISOString();
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', startedAt = ?, owner = ?, heartbeatAt = ? WHERE id = ?", [at, process.pid, at, going]);

  const status = await r.run("status");
  assert.equal(status.code, 0);
  assert.deepEqual(Object.keys(status.line), ["ok", "running", "address", "app", "counts", "health"]);
  assert.deepEqual([status.line.running, status.line.address, status.line.app], [false, null, null]);
  // Two to-dos are open: the gate of the waiting run, and the one the test opened.
  assert.deepEqual(status.line.counts, { queued: 2, parked: 1, leased: 1, open: 2, runs: { queued: 1, running: 1, waiting: 1 } });
  // The health is the doctor's: the same status, and as many problems and warnings as it would print.
  const doctor = await r.run("doctor");
  const findings = doctor.line.findings as Finding[];
  assert.deepEqual(status.line.health, {
    status: doctor.line.status,
    problems: findings.filter((one) => one.severity === "problem").length,
    warnings: findings.filter((one) => one.severity === "warning").length,
  });
  // The waiting run and the two to-dos that are open are said, and nothing else is wrong.
  assert.deepEqual([doctor.line.status, codesOf(doctor.line)], ["ok", ["run.waiting", "todo.open", "role.no-validator"]]);

  // The probe says this company's server answers: the run goes on, with the address of the page and what the server said of itself.
  const app = { pid: 4500, startedAt: "2026-01-15T09:00:00.000Z", uptimeSeconds: 12, root: r.root, version: "0.0.0" };
  r.wire({ probe: () => ({ port: 4500, answer: { ok: true, app } }) });
  const live = await r.run("status");
  assert.deepEqual([live.line.running, live.line.address, live.line.app], [true, "http://127.0.0.1:4500", app]);
  assert.equal(codesOf((await r.run("doctor")).line).some((code) => code.startsWith("server.")), false, "this company's server answers: nothing is said of the server");

  // Another company's server answers: nothing goes on here, and health says whose it is.
  const beside = `${r.root}-beside`;
  r.wire({ probe: () => ({ port: 4500, answer: { ok: true, app: { ...app, root: beside } } }) });
  const foreign = await r.run("status");
  assert.deepEqual([foreign.line.running, foreign.line.address, foreign.line.app], [false, null, null]);
  assert.deepEqual(foreign.line.health, { status: "problem", problems: 1, warnings: 0 });
});

test("18. doctor: nothing answers on the port of the company: server.absent; with the port 0 and no server.json: no finding of the server; exit 1 with a problem, 0 with a warning alone", async (t) => {
  // The port of the company is one the test took and closed a moment before: nobody listens on it.
  const closed = await freePort();
  const asked = rig(t, { world: { company: { server: { port: closed } } } });
  asked.wire({ probe: () => ({ port: closed, answer: null }) });
  const absent = await asked.run("doctor");
  shaped(absent);
  assert.equal(absent.code, 0, "a warning alone exits 0");
  assert.equal(absent.line.status, "warning");
  assert.deepEqual(findingOf(absent.line, "server.absent"), {
    code: "server.absent",
    severity: "warning",
    message: `The server is not running on http://127.0.0.1:${closed}.`,
    fix: "foreman start",
  });

  // The port 0 and no server.json: there was nothing to ask, wired or not.
  const quiet = rig(t);
  const blind = await quiet.run("doctor");
  assert.equal(blind.code, 0);
  assert.deepEqual(blind.line, {
    ok: true,
    status: "ok",
    findings: [{ code: "role.no-validator", severity: "info", message: 'Role writer has no validator of its own: only "the file exists and is not empty" is checked.', fix: "Register one in a company module." }],
  });
  quiet.wire();
  const wired = await quiet.run("doctor");
  assert.deepEqual(wired.line, blind.line);
  assert.deepEqual(
    quiet.calls.map((one) => one.which),
    ["extensions", "probe"],
    "the extensions of the company, and the probe that says there was no port to ask",
  );

  // A problem: another company's server answers on the port. The line is the doctor's, not the error line.
  const other = `${asked.root}-beside`;
  asked.wire({ probe: () => ({ port: closed, answer: { ok: true, app: { root: other } } }) });
  const taken = await asked.run("doctor");
  shaped(taken);
  assert.equal(taken.code, 1);
  assert.deepEqual([taken.line.ok, taken.line.status], [false, "problem"]);
  assert.deepEqual(findingOf(taken.line, "server.foreign"), {
    code: "server.foreign",
    severity: "problem",
    message: `port ${closed} is taken by Foreman of another company (${other}): change server.port in company/config/company.json`,
    fix: "Change server.port in company/config/company.json.",
  });
  assert.deepEqual(taken.err, []);

  // A config file that is wrong, and a value changed by hand in the ledger: each is the finding of §6.20.
  const wrong = rig(t);
  wrong.world.write("company/config/roles.json", JSON.stringify({ roles: [{ id: "writer" }] }));
  execute(wrong.world.ctx.ledger, "INSERT INTO settings (key, value, updatedAt) VALUES ('queue', '{\"attempts\":\"many\"}', '2026-01-15T09:00:00.000Z')");
  const broken = await wrong.run("doctor");
  assert.equal(broken.code, 1);
  assert.deepEqual(codesOf(broken.line), ["config.invalid"]);
  assert.equal(findingOf(broken.line, "config.invalid").message, "company/config/roles.json: roles[0].name is needed");
  wrong.world.write("company/config/roles.json", JSON.stringify({ roles: [] }));
  const stored = await wrong.run("doctor");
  assert.equal(stored.code, 1);
  assert.equal(
    findingOf(stored.line, "config.invalid").message,
    `the stored setting queue.attempts: must be a whole number from 1 to 20 (got "many"). Change it with "settings set queue '{"attempts":3}'"`,
  );
  // The command goes right all the same, so that the operator can right it: `status` says the problem.
  assert.deepEqual((await wrong.run("status")).line.health, { status: "problem", problems: 1, warnings: 0 });
  // The one command of company.json that Foreman starts itself is read by the rules of every command line, as the app reads it (§6.12): a server would refuse to open on it.
  const waker = rig(t, { world: { company: { commands: { wake: ["waker.cmd", "{job}"] } } } });
  const notStarted = await waker.run("doctor");
  assert.equal(notStarted.code, 1);
  assert.equal(
    findingOf(notStarted.line, "config.invalid").message,
    'company/config/company.json: commands.wake: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs',
  );

  // A warning alone: the oldest ready job has waited for half of the idle time, and no worker came.
  const waiting = rig(t);
  const old = waiting.task();
  const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();
  execute(waiting.world.ctx.ledger, "UPDATE jobs SET createdAt = ?, availableAt = ? WHERE id = ?", [ago(20), ago(20), old.id]);
  const overdue = await waiting.run("doctor");
  assert.equal(overdue.code, 0);
  assert.equal(overdue.line.status, "warning");
  assert.match(findingOf(overdue.line, "worker.overdue").message, new RegExp(`^The oldest ready job ${old.id} has waited \\d+ min; the last worker visit was never\\.$`));
  // For the whole of the idle time with nobody coming, it is a problem, and the warning stands beside it.
  execute(waiting.world.ctx.ledger, "UPDATE jobs SET createdAt = ?, availableAt = ? WHERE id = ?", [ago(45), ago(45), old.id]);
  const nobody = await waiting.run("doctor");
  assert.deepEqual([nobody.code, nobody.line.status, findingOf(nobody.line, "worker.absent").severity, codesOf(nobody.line)], [1, "problem", "problem", ["worker.absent", "worker.overdue", "role.no-validator"]]);
});

test("23. doctor on a ledger whose write lock is held: the line is the ledger.locked finding and the exit code is 1; on a file that is not a database: the error line", async (t) => {
  const r = rig(t);
  // Another connection holds the write lock, as a process that stopped in the middle of a change would.
  const holder = new DatabaseSync(ledgerFile(r));
  holder.exec("BEGIN IMMEDIATE");
  let doctor: Run | undefined;
  try {
    // The opening waits for the lock as long as the busy timeout of the ledger, and then says it is held.
    doctor = await r.run("doctor");
  } finally {
    holder.exec("ROLLBACK");
    holder.close();
  }
  assert.equal(doctor.code, 1);
  assert.deepEqual(doctor.line, {
    ok: false,
    status: "problem",
    findings: [
      {
        code: "ledger.locked",
        severity: "problem",
        message: `the ledger cannot be opened: the ledger file ${ledgerFile(r)} is held by another process (database is locked): close what holds it, or wait and try again`,
        fix: "Close what holds it, or wait.",
      },
    ],
  });
  assert.deepEqual(doctor.err, []);

  // A file that is no ledger: no finding, the error line of the command, and what to check.
  const broken = rig(t);
  broken.world.ctx.ledger.close();
  for (const name of ["foreman.db", "foreman.db-wal", "foreman.db-shm"]) rmSync(broken.file(`company/state/${name}`), { force: true });
  writeFileSync(ledgerFile(broken), "not a database");
  const unreadable = await broken.run("doctor");
  assert.equal(unreadable.code, 1);
  assert.deepEqual(Object.keys(unreadable.line), ["ok", "command", "error"]);
  assert.equal(unreadable.line.command, "doctor");
  assert.match(
    unreadable.line.error as string,
    new RegExp(`^the ledger file ${ledgerFile(broken).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is not a ledger this Foreman can read \\(.+\\): check that it is a SQLite file, and that this user may read its folder and write in it$`),
  );
  assert.deepEqual(unreadable.err, [], "for a ledger that cannot be read a message was written: no trace");
});

test("28. an extensions that rejects: the error line of the command and the exit code 1; when it rejects with ledger.locked, doctor prints the finding of §6.20", async (t) => {
  const r = rig(t);
  const said = "company/modules/desk.ts: the module threw when imported";
  r.wire({ extensions: () => Promise.reject(new ForemanError("app.module", said)) });
  for (const command of ["settings", "status", "doctor"]) {
    const run = await r.run(command);
    assert.deepEqual(run.line, { ok: false, command, error: said });
    assert.equal(run.code, 1);
    assert.deepEqual(run.err, [], "an error a message was written for leaves no trace");
  }

  const held = "the ledger file is held by another process (database is locked): close what holds it, or wait and try again";
  r.wire({ extensions: () => Promise.reject(new ForemanError("ledger.locked", held)) });
  const doctor = await r.run("doctor");
  assert.deepEqual(doctor.line, {
    ok: false,
    status: "problem",
    findings: [{ code: "ledger.locked", severity: "problem", message: `the ledger cannot be opened: ${held}`, fix: "Close what holds it, or wait." }],
  });
  assert.equal(doctor.code, 1);
  assert.deepEqual((await r.run("settings")).line, { ok: false, command: "settings", error: held }, "for any other command the same rejection is the error line");

  // What nobody wrote a message for: the line says what was thrown, and the trace is on stderr alone.
  r.wire({ extensions: () => Promise.reject(new TypeError("boom")) });
  const crashed = await r.run("doctor");
  assert.deepEqual(crashed.line, { ok: false, command: "doctor", error: "boom" });
  assert.equal(crashed.code, 1);
  assert.equal(crashed.err.length, 1);
  assert.match(crashed.err[0], /^TypeError: boom\n\s+at /);
  r.wire({ extensions: () => Promise.reject("a text") });
  const thrown = await r.run("status");
  assert.deepEqual(thrown.line, { ok: false, command: "status", error: "a text" });
  assert.deepEqual(thrown.err, []);
});
