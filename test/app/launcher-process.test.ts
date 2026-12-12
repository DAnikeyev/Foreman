// The launcher's `stop` and the signals of the system, against processes of the machine (§6.21): what the
// fakes of launcher-stop.test.ts can say nothing of, for it is the system that ends a process. A program that
// answers as a server of this company, and stops for nothing, is killed by the pid it named: with a term
// where the system has signals, and then with the signal no process answers. Where it has them, a real
// server ends an interrupt and a term from the system as it answers `POST /api/stop` (§7.13): by itself,
// with the code 0. On Windows no signal is answered, and a kill ends a process at once.
//
// Each process takes any free port of the machine. It is stopped by its handle before the folder goes,
// whatever became of the test.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { launcherStop } from "../../src/app/index.ts";
import type { LaunchOptions } from "../../src/app/index.ts";
import { recentEvents } from "../../src/core/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { alive, ownLines, PATIENCE, serverFileOf, startCli, startNode } from "./helpers/proc.ts";
import { SERVER, serverFile, TOKEN } from "./helpers/launcher.ts";
import type { Kill } from "./helpers/launcher.ts";
import { rig, stateFiles } from "./helpers/rig.ts";

const WEDGED_PATH = "wedged-server.mjs";

/**
 * A server that answers as one of Foreman (§6.19), on any free port, and stops for nothing: not
 * `POST /api/stop`, and not a term. It says which port it took, and each time it is asked to stop, with
 * which token. A plain script of the machine: it is started by a test, and by nothing of the kernel.
 */
const WEDGED = [
  'import { createServer } from "node:http";',
  "const [root, header] = process.argv.slice(2);",
  'process.on("SIGTERM", () => undefined);',
  "createServer((request, response) => {",
  '  if (request.url === "/api/stop") {',
  // The name of a header comes lower-cased over HTTP, whatever case the company writes it in.
  '    const said = { route: request.url, method: request.method, token: request.headers[header.toLowerCase()] ?? null };',
  '    process.stdout.write(`${JSON.stringify(said)}\\n`);',
  "  }",
  '  const body = request.url === "/api/health" ? { ok: true, app: { pid: process.pid, root } } : { ok: true };',
  '  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));',
  '}).listen(0, "127.0.0.1", function () {',
  '  process.stdout.write(`${JSON.stringify({ port: this.address().port })}\\n`);',
  "});",
].join("\n");

/** Stands between the launcher and `process.kill` while `run` goes: every ask goes on to the system, and is kept. */
async function letThrough(run: () => Promise<void>): Promise<Kill[]> {
  const real = process.kill;
  const killed: Kill[] = [];
  process.kill = ((pid: number, signal?: NodeJS.Signals) => {
    killed.push([pid, signal]);
    return real(pid, signal);
  }) as typeof process.kill;
  try {
    await run();
  } finally {
    process.kill = real;
  }
  return killed;
}

test("stop with a real program that answers as this company's server and stops for nothing: it is asked to stop once, with the token, and then killed by its pid, by a plain kill and, where that is a term nobody answers, by SIGKILL; its file is removed and said stale", async (t) => {
  const r = rig(t);
  r.write(WEDGED_PATH, WEDGED);
  const child = startNode(r, r.file(WEDGED_PATH), [r.world.root, r.world.ctx.company.tokenHeader]);
  const { port } = await child.first();
  // The file names the program as a server of this company leaves it, with the token: the graceful way is tried first.
  serverFile(r, { pid: child.pid, port: port as number });
  const options = (): LaunchOptions => ({
    ctx: r.world.ctx,
    entry: r.entry,
    // The clock is the test's, and no wait is a real one; but a moment of the machine's goes by with each step,
    // for the system needs one to end a process.
    sleep: async (ms) => {
      r.world.clock.advance(ms);
      await sleep(15);
    },
  });
  const killed = await letThrough(async () => {
    assert.deepEqual(await launcherStop(options()), { ok: true, stopped: child.pid, graceful: false, runs: [], removed: "a stale server.json" });
  });
  assert.deepEqual(
    killed,
    process.platform === "win32" ? [[child.pid, undefined]] : [[child.pid, undefined], [child.pid, "SIGKILL"]],
    "the pid the server named, and no other: a plain kill, and then, where the system has signals and the first was a term it went on answering, the one no process answers",
  );
  assert.deepEqual(child.lines().filter((one) => one.route === "/api/stop"), [{ route: "/api/stop", method: "POST", token: TOKEN }], "asked to stop once, with the token of the file");
  // It is gone, and nothing of it is left in the state folder: it removed no file of its own, so the launcher did.
  await child.ended;
  assert.deepEqual([alive(child.pid), stateFiles(r).some((name) => name.startsWith("server.json"))], [false, false]);
  assert.equal(existsSync(r.file(SERVER)), false);
});

test("a real server ends an interrupt, a term and a hang-up from the system as it answers POST /api/stop: with the code 0 by itself, its file removed and the event app.stopped written; on Windows, where no signal is answered, the same kill ends it at once, and its file stays", async (t) => {
  const r = rig(t);
  const said: string[] = [];
  // A hang-up is sent where the system has it: Windows has no signal to send for it.
  const signals = ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? [] : ["SIGHUP"])] as NodeJS.Signals[];
  for (const signal of signals) {
    const child = startCli(r, ["serve", "--root", r.world.root, "--port", "0"], { env: { FOREMAN_ROOT: "" } });
    const line = await child.first();
    const file = serverFileOf(r);
    assert.deepEqual([line.port, file.pid], [file.port, child.pid], `${signal}: its line and its file say the port and the process`);
    // From the system, as an interrupt of the keyboard, a `kill` of the shell and a terminal that closes give it: by the pid, never by a name.
    process.kill(child.pid, signal);
    await until(() => !alive(child.pid), `${signal}: the server to end`, PATIENCE);
    const ended = await child.ended;
    assert.equal(ended.out, `${JSON.stringify(line)}\n`, `${signal}: the one line it printed, and nothing more`);
    if (process.platform === "win32") {
      said.push("app.started");
      // No signal is answered on Windows: the kill ends the process at once, and it says nothing on its way out.
      // Its file stays, and is stale from now on (§6.21).
      assert.deepEqual([ended.code, existsSync(r.file(SERVER))], [1, true], `${signal}: ended at once, and its file is where it was`);
    } else {
      said.push("app.started", "app.stopped");
      assert.deepEqual([ended.code, ownLines(ended.err)], [0, []], `${signal}: it ended by itself, and said nothing of its own on stderr`);
      assert.equal(existsSync(r.file(SERVER)), false, `${signal}: it removed its file`);
    }
    assert.equal(await r.silent(file.port), true, `${signal}: its port answers no more`);
    assert.deepEqual(
      recentEvents(r.world.ctx.ledger, 20)
        .map((one) => one.kind)
        .reverse()
        .filter((kind) => kind.startsWith("app.")),
      said,
      `${signal}: what the servers said of themselves, in the order of the log`,
    );
  }
});
