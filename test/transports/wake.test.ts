// Waking a worker (§6.12): the one command of company.json that Foreman starts itself. The command
// is a command line as transports.json writes one, and it runs once for a job that waits for a
// worker — as a headless transport starts its child, and then let go. The child is a fake in most of
// what follows, and a program that runs in one test. The row of the server is asked in test/http, and
// the control of the page in test/modules.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ForemanError, recentEvents, Refusal } from "../../src/core/index.ts";
import { readWakeCommand, wakeWorkerOf } from "../../src/transports/index.ts";
import { configError, rejection } from "../core/helpers/check.ts";
import { until } from "../core/helpers/world.ts";
import { rig, turns } from "./helpers/rig.ts";
import { FAKE_PID, fakeSpawner } from "./helpers/spawner.ts";

/** The command of a company that wakes its workers, with the four placeholders of §6.12, each once. */
const WAKE = ["{node}", "company/wakers/wake.mjs", "--root", "{root}", "--job", "{job}", "--role", "{role}"];
const AT = "company/config/company.json: ";

/** A company that gives the command, with a fake in the place of the spawn. */
function waking(t: TestContext) {
  const r = rig(t, { world: { company: { commands: { wake: WAKE } } } });
  const spawn = fakeSpawner();
  const wake = wakeWorkerOf(r.world.ctx, { spawn });
  assert.ok(wake !== null, "the company gives the command, so there is a wake");
  return { r, spawn, wake };
}

/** Whether no process runs under `pid` any more. */
function gone(pid: number | null): boolean {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

test("a job that waits for a worker: the command runs once for it, its placeholders filled, in the root, with no window and no shell, and let go; it leases nothing, and one line is written to the log", async (t) => {
  const { r, spawn, wake } = waking(t);
  const job = r.task();
  const before = r.kinds();
  assert.deepEqual(await wake(job.id), { pid: FAKE_PID });
  const first = spawn.starts[0];
  assert.equal(first?.file, process.execPath, "{node} is the running node, and the program is the first of the command");
  assert.deepEqual(first?.args, ["company/wakers/wake.mjs", "--root", r.world.ctx.root, "--job", job.id, "--role", "writer"]);
  // As a headless transport starts its child, and then let go: detached, with nothing piped, so that the session it opens outlives the process which opened it.
  assert.deepEqual(Object.fromEntries(Object.entries(first?.options ?? {}).filter(([key]) => key !== "env")), {
    cwd: r.world.ctx.root,
    windowsHide: true,
    shell: false,
    detached: true,
    stdio: "ignore",
  });
  assert.deepEqual({ ...first?.options.env }, { ...process.env }, "the environment of the process which started it");
  assert.deepEqual([spawn.starts.length, r.queue.get(job.id)?.status, r.attempts().length, r.kinds().slice(before.length)], [1, "queued", 0, ["job.woken"]]);
  assert.equal(r.messages().at(-1), `${job.id} woken: ${process.execPath} company/wakers/wake.mjs --root ${r.world.ctx.root} --job ${job.id} --role writer`);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 1)[0]?.data, { job: job.id, role: "writer", pid: FAKE_PID });
});

test("a command longer than a line of the log keeps is cut there, with how it ended told by the job and the pid alone", async (t) => {
  const long = ["{node}", "company/wakers/wake.mjs", "x".repeat(400)];
  const r = rig(t, { world: { company: { commands: { wake: long } } } });
  const wake = wakeWorkerOf(r.world.ctx, { spawn: fakeSpawner() });
  assert.ok(wake !== null);
  const job = r.task();
  await wake(job.id);
  const line = r.messages().at(-1) ?? "";
  // The command is cut to 300 characters; what says which job it is comes before it.
  assert.deepEqual([line.startsWith(`${job.id} woken: ${process.execPath} company/wakers/wake.mjs xxx`), line.length, line.endsWith("…")], [true, `${job.id} woken: `.length + 300, true]);
});

test("a job that is not there, a to-do, or a job that is not waiting for a worker: refused before anything is started", async (t) => {
  const { r, spawn, wake } = waking(t);
  const made = r.queue.openTodo({ title: "Read the report", origin: "operator" });
  const held = r.task();
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, held.id);
  for (const [id, status, message] of [
    ["j-nope", 404, "no job j-nope"],
    [made.id, 409, `${made.id} is a to-do: it waits for the operator, and no worker is woken for it`],
    [held.id, 409, `${held.id} is leased, not queued: a worker is woken for a job that waits for one`],
  ] as const) {
    const error = await rejection(() => wake(id), "refused", message);
    assert.ok(error instanceof Refusal);
    assert.equal(error.status, status);
  }
  assert.equal(spawn.starts.length, 0);
});

test("a command that cannot be started is said by the wake itself: wake.failed, and nothing is in the log", async (t) => {
  const { r, spawn, wake } = waking(t);
  // The system says it a moment after the call, and not by the call: the answer waits for that moment.
  spawn.onSpawn = (start) => start.child.never(Object.assign(new Error("spawn wake.mjs ENOENT"), { code: "ENOENT" }));
  const job = r.task();
  const before = r.kinds();
  const error = await rejection(() => wake(job.id), "wake.failed", "the wake command could not be started: spawn wake.mjs ENOENT");
  assert.ok(error instanceof ForemanError);
  assert.deepEqual([r.kinds().slice(before.length), r.queue.get(job.id)?.status], [[], "queued"]);

  // And when the call itself throws.
  const thrown = wakeWorkerOf(r.world.ctx, {
    spawn: () => {
      throw new Error("no such way to start it");
    },
  });
  assert.ok(thrown !== null);
  await rejection(() => thrown(r.task().id), "wake.failed", "the wake command could not be started: no such way to start it");
});

test("a start that fails only after the answer was made: the answer stands, and the log then says that nothing was started", async (t) => {
  const r = rig(t, { world: { company: { commands: { wake: WAKE } } } });
  const spawn = fakeSpawner();
  // The system says it a turn later, where the answer of a wake has waited for one turn and no longer.
  spawn.onSpawn = (start) => {
    setImmediate(() => start.child.never(new Error("spawn wake.mjs ENOENT")));
  };
  const wake = wakeWorkerOf(r.world.ctx, { spawn, tick: async () => undefined });
  assert.ok(wake !== null);
  const job = r.task();
  assert.deepEqual(await wake(job.id), { pid: FAKE_PID });
  assert.equal(r.kinds().at(-1), "job.woken");
  await turns(3);
  assert.deepEqual([r.kinds().at(-1), r.messages().at(-1)], ["job.woken", `${job.id}: the wake command could not be started: spawn wake.mjs ENOENT`]);
});

test("how the command ended is said once it ends badly, by the job and the pid; one that ended well is not written again", async (t) => {
  const { r, spawn, wake } = waking(t);
  const first = r.task();
  const second = r.task();
  await wake(first.id);
  await wake(second.id);
  const before = r.kinds().length;
  spawn.starts[0]?.child.exit(2);
  await turns(3);
  assert.deepEqual([r.kinds().slice(before), r.messages().slice(before)], [["job.woken"], [`${first.id}: the wake command ended with code 2`]]);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 1)[0]?.data, { job: first.id, role: "writer", pid: FAKE_PID });
  spawn.starts[1]?.child.exit(0);
  await turns(3);
  assert.equal(r.kinds().length, before + 1);
});

test("a company that gives no wake command wakes nobody: there is nothing to run", (t) => {
  const r = rig(t);
  assert.equal(wakeWorkerOf(r.world.ctx), null);
});

test("commands.wake is a command line as transports.json writes one: kept as it is, or refused by the rules of every command line, with the file named", () => {
  assert.deepEqual(readWakeCommand(WAKE), WAKE);
  const wrong: readonly [unknown, string | null][] = [
    ["{node} company/wakers/wake.mjs", `${AT}commands.wake: must be an array of strings, the program first and its arguments after (got "{node} company/wakers/wake.mjs")`],
    [[], `${AT}commands.wake: must hold at least the program, and its arguments after (got [])`],
    [["  "], `${AT}commands.wake[0]: must name the program to start (got "  ")`],
    [["{node}", 7], `${AT}commands.wake[1]: must be a text (got 7)`],
    [["waker.cmd", "{job}"], `${AT}commands.wake: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs`],
    [["WAKER.BAT", "{job}"], `${AT}commands.wake: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs`],
    // The program alone is looked at for that: a script of a shell as an argument is a file like any other.
    [["{node}", "company/wakers/build.bat", "{job}"], null],
    [["{node}", "company/wakers/wake.mjs", "{promptFile}"], `${AT}commands.wake[2]: {promptFile} is not a placeholder: the placeholders are {node}, {root}, {job}, {role}`],
    [["{node}", "{prompt}"], `${AT}commands.wake[1]: {prompt} is not a placeholder: the placeholders are {node}, {root}, {job}, {role}`],
  ];
  for (const [value, message] of wrong) {
    // What is right is kept as it is written: nothing is thrown for it.
    if (message === null) assert.deepEqual(readWakeCommand(value as readonly string[]), value);
    else configError(() => readWakeCommand(value as readonly string[]), message);
  }
  // A brace that opens no word is a character of an argument.
  assert.deepEqual(readWakeCommand(["{node}", "company/{wakers/one.mjs"]), ["{node}", "company/{wakers/one.mjs"]);
});

test("a company that gives a command no worker can be started with: refused where the wake is made, and nothing is ever started with it", (t) => {
  const r = rig(t, { world: { company: { commands: { wake: ["waker.cmd", "{job}"] } } } });
  const spawn = fakeSpawner();
  configError(() => wakeWorkerOf(r.world.ctx, { spawn }), `${AT}commands.wake: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs`);
  assert.equal(spawn.starts.length, 0);
});

test("a real command: the wake starts it let go, it runs to its end, and it is gone before the folder of the company goes", async (t) => {
  const r = rig(t, { world: { company: { commands: { wake: ["{node}", "company/wakers/wake.mjs", "{job}", "{role}"] } } } });
  // A program that writes what it was given, and ends.
  mkdirSync(r.file("company/wakers"), { recursive: true });
  writeFileSync(
    r.file("company/wakers/wake.mjs"),
    [
      'import { writeFileSync } from "node:fs";',
      'writeFileSync(new URL("./seen.json", import.meta.url), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), pid: process.pid }));',
      "",
    ].join("\n"),
    "utf8",
  );
  const wake = wakeWorkerOf(r.world.ctx);
  assert.ok(wake !== null);
  const job = r.task();
  const before = r.kinds();
  const { pid } = await wake(job.id);
  assert.equal(typeof pid, "number");
  await until(() => existsSync(r.file("company/wakers/seen.json")), "the wake command to have run");
  assert.deepEqual(JSON.parse(readFileSync(r.file("company/wakers/seen.json"), "utf8")), { argv: [job.id, "writer"], cwd: r.world.ctx.root, pid });
  // It ended well: the one line of the log is the wake itself.
  await until(() => gone(pid), "the wake command to be gone");
  assert.deepEqual(r.kinds().slice(before.length), ["job.woken"]);
});
