// The commands that need every area (§6.21, §7.11): `serve`, `start` and `stop`. Until the composition
// root is wired each says so in the error line; with a wiring, each prints what its function says and
// ends with its `ok`. `serve` is the one command that stays, as long as its server does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../../src/cli/index.ts";
import { ForemanError } from "../../src/core/index.ts";
import { runNode, until } from "../core/helpers/world.ts";
import { rig } from "./helpers/rig.ts";

/** The entry of the command line, as a process is started on it. */
const ENTRY = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));
const NOT_WIRED = "not wired yet: the composition root is not built";
const ADDRESS = "http://127.0.0.1:4500";

/** Lets the event loop turn once. */
function turn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test("19. serve, start and stop with no wiring: the error line", async (t) => {
  const r = rig(t);
  // Nothing wired is `null`, and it is the empty object that `src/app/wiring.ts` holds until the composition root is built.
  for (const deps of [null, {}]) {
    r.deps = deps;
    for (const command of ["serve", "start", "stop"]) {
      const run = await r.run(command, "--root", r.root);
      assert.deepEqual(run.line, { ok: false, command, error: NOT_WIRED });
      assert.equal(run.code, 1);
      assert.deepEqual(run.err, []);
    }
  }
  // The same as a process of its own: one line, and it ends by itself with the code 1.
  const child = await runNode([ENTRY, "serve", "--root", r.root], { env: { FOREMAN_ROOT: "" } });
  assert.equal(child.code, 1);
  assert.equal(child.out, `${JSON.stringify({ ok: false, command: "serve", error: NOT_WIRED })}\n`);
  assert.equal(child.err, "");
  // The rest of the command line works all the same.
  assert.equal((await r.run("status")).code, 0);
});

test("19b. with a fake deps each prints what its result says and ends with its ok", async (t) => {
  const r = rig(t);
  r.wire({
    start: () => ({ ok: true, alreadyRunning: true, address: ADDRESS, pid: 4500, opened: false }),
    stop: () => ({ ok: true, running: false, removed: "a stale server.json" }),
  });
  const quiet = await r.run("start", "--quiet");
  assert.deepEqual(quiet.line, { ok: true, alreadyRunning: true, address: ADDRESS, pid: 4500, opened: false });
  assert.equal(quiet.code, 0);
  assert.deepEqual(quiet.err, []);
  assert.deepEqual(r.calls.at(-1), { which: "start", root: r.root, options: { quiet: true } });
  await r.run("start");
  assert.deepEqual(r.calls.at(-1)?.options, { quiet: false }, "without --quiet the page is opened");
  const stop = await r.run("stop");
  assert.deepEqual(stop.line, { ok: true, running: false, removed: "a stale server.json" });
  assert.equal(stop.code, 0);
  assert.deepEqual(r.calls.at(-1), { which: "stop", root: r.root, options: {} });
  assert.equal((await r.run("stop", "now")).line.error, 'unknown argument "now": stop');

  // A failure is the error line: the message of the launcher, and what it adds beside it, as a start that failed adds its log (§6.21).
  const log = { log: "company/state/foreman.log", tail: "--- started by the launcher ---\nport 4500 is taken" };
  r.wire({ start: () => ({ ok: false, command: "start", error: `the server did not answer on ${ADDRESS} in 20 s`, ...log }) });
  const failed = await r.run("start");
  assert.equal(failed.code, 1);
  assert.deepEqual(failed.line, { ok: false, command: "start", error: `the server did not answer on ${ADDRESS} in 20 s`, ...log });
  const held = "port 4500 is held by Foreman of another company (another root): nothing was stopped";
  r.wire({ stop: () => ({ ok: false, error: held }) });
  assert.deepEqual((await r.run("stop")).line, { ok: false, command: "stop", error: held });
  assert.equal((await r.run("stop")).code, 1);

  // A function of the wiring that rejects: its message is the error line of the command.
  const said = "company/modules/desk.ts: the module threw when imported";
  r.wire({ start: () => Promise.reject(new ForemanError("app.module", said)) });
  const rejected = await r.run("start");
  assert.deepEqual(rejected.line, { ok: false, command: "start", error: said });
  assert.deepEqual(rejected.err, []);
  r.wire({ start: () => Promise.reject(new TypeError("boom")) });
  const crashed = await r.run("start");
  assert.deepEqual(crashed.line, { ok: false, command: "start", error: "boom" });
  assert.equal(crashed.err.length, 1, "what nobody wrote a message for leaves its trace on stderr");
  r.wire({ start: () => Promise.reject("a text") });
  assert.deepEqual((await r.run("start")).line, { ok: false, command: "start", error: "a text" });

  // `serve` prints what it resolved to when the server listened; `--port` is given after the root.
  r.wire({ serve: (_root, options) => ({ address: ADDRESS, port: options?.port ?? 4500, pid: 4500, done: Promise.resolve() }) });
  const served = await r.run("serve", "--port", "0");
  assert.deepEqual(served.line, { ok: true, address: ADDRESS, port: 0, pid: 4500 });
  assert.equal(served.code, 0);
  assert.deepEqual(r.calls.at(-1), { which: "serve", root: r.root, options: { port: 0 } });
  await r.run("serve");
  assert.deepEqual(r.calls.at(-1)?.options, {}, "no port given: the company file says");
  // A server that cannot listen says why before anything is printed.
  r.wire({ serve: () => Promise.reject(new ForemanError("app.port", "port 4500 is taken")) });
  const taken = await r.run("serve");
  assert.deepEqual(taken.line, { ok: false, command: "serve", error: "port 4500 is taken" });
  assert.equal(taken.code, 1);
});

test("24. a fake serve whose done resolves later: the line is printed when serve resolves, and runCli returns 0 only when done does", async (t) => {
  const r = rig(t);
  let listen: () => void = () => undefined;
  let finish: () => void = () => undefined;
  const listening = new Promise<void>((resolve) => {
    listen = resolve;
  });
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  r.wire({
    serve: async () => {
      await listening;
      return { address: ADDRESS, port: 4500, pid: 4500, done };
    },
  });
  const out: string[] = [];
  let ended = false;
  const running = runCli(["serve"], r.deps, { out: (text) => void out.push(text), err: (text) => void assert.fail(`nothing is expected on stderr: ${text}`) }).then((code) => {
    ended = true;
    return code;
  });
  await turn();
  await turn();
  assert.deepEqual(out, [], "the server does not listen yet: nothing is printed");
  assert.equal(ended, false);

  listen();
  await until(() => out.length === 1, "the line to be printed when the server listens");
  assert.deepEqual(JSON.parse(out[0]), { ok: true, address: ADDRESS, port: 4500, pid: 4500 });
  await turn();
  assert.equal(ended, false, "the command stays as long as the server does");

  finish();
  assert.equal(await running, 0);
  assert.equal(out.length, 1, "nothing else is printed when the server stopped");

  // A server that fails while it runs: its line is out already, so what went wrong is said on stderr alone, and the code is 1.
  r.wire({ serve: () => ({ address: ADDRESS, port: 4500, pid: 4500, done: Promise.reject(new Error("the ledger closed under the server")) }) });
  const crashed = await r.run("serve");
  assert.deepEqual(crashed.line, { ok: true, address: ADDRESS, port: 4500, pid: 4500 });
  assert.equal(crashed.code, 1);
  assert.equal(crashed.err.length, 1);
  assert.match(crashed.err[0], /^Error: the ledger closed under the server\n\s+at /);
});
