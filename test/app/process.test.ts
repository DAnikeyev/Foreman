// The command line's `serve` as a process of the machine, through the real `deps` (§6.21; test 14 of §7.13):
// the process prints one line when its server listens, ends with the code 0 by itself once the server was
// stopped over the page with the token of `server.json`, and on a port that is taken says so and ends
// with the code 1, having written nothing. A second company stands beside the first: a server of another
// root is what holds the port.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { iso, recentEvents, VERSION } from "../../src/core/index.ts";
import { freePort, until } from "../core/helpers/world.ts";
import { ownLines, serverFileOf, startCli } from "./helpers/proc.ts";
import { body, rig, stateFiles } from "./helpers/rig.ts";

interface Health {
  ok: boolean;
  app: { pid: number; startedAt: string; uptimeSeconds: number; root: string; version: string };
}

const SERVER = "company/state/server.json";

test("14. serve as a child process (process.execPath, src/cli/main.ts, serve --root {root} --port 0): one line with a port, /api/health answers, POST /api/stop with the token of server.json ends it with the code 0 by itself, and server.json is gone", async (t) => {
  const r = rig(t);
  const child = startCli(r, ["serve", "--root", r.world.root, "--port", "0"], { env: { FOREMAN_ROOT: "" } });
  const line = await child.first();

  // The line says where the server listens and which process it is; its file says the same, and the token with it.
  const file = serverFileOf(r);
  assert.deepEqual(line, { ok: true, address: `http://127.0.0.1:${file.port}`, port: file.port, pid: child.pid });
  assert.ok(file.port > 0, "a port of the machine, and not the 0 that was asked");
  assert.deepEqual([file.pid, file.root, file.version, file.token.length, /^[0-9a-f]{48}$/.test(file.token), file.startedAt <= iso(Date.now())], [child.pid, r.world.root, VERSION, 48, true, true]);
  assert.deepEqual(stateFiles(r).filter((name) => name.startsWith("server.json")), ["server.json"], "one file, and no temporary one beside it");

  // The page answers, and says of itself the process that was started, when it started, and where it is.
  const health = body<Health>(await r.get(file.port, "/api/health"));
  assert.deepEqual([health.ok, health.app], [true, { pid: child.pid, startedAt: file.startedAt, uptimeSeconds: 0, root: r.world.root, version: VERSION }]);
  assert.equal((await r.get(file.port, "/")).status, 200, "the page is there");

  // Stopped over the page with the token of the file: the process ends by itself, with the code 0, and its file is gone.
  assert.equal((await r.post(file.port, "/api/stop", {}, "not-the-token")).status, 403, "another token stops nothing");
  assert.equal(body<{ ok: boolean }>(await r.post(file.port, "/api/stop", {}, file.token)).ok, true);
  const ended = await child.ended;
  assert.deepEqual([ended.code, ownLines(ended.err)], [0, []], "it ended by itself, and said nothing of its own on stderr");
  assert.equal(ended.out, `${JSON.stringify(line)}\n`, "the one line it printed, and nothing more");
  await until(() => !existsSync(r.file(SERVER)), "server.json to be gone");
  assert.equal(await r.silent(file.port), true, "its port answers no more");
  assert.equal(stateFiles(r).some((name) => name.startsWith("server.json")), false, "and nothing of it is left in the state folder");
  // Its own log, read from another connection as a process would: the server said that it started and that it stopped.
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 5).map((one) => one.kind).reverse(), ["app.started", "app.stopped"]);
  // Nothing holds the folder: the rig removes it.
  await r.close();
  assert.equal(existsSync(r.world.root), false);
});

test("14b. serve as a child process on a port that is taken by a server of another root: the error line with port {n} is taken, the code 1 by itself, and no server.json in the root it was given", async (t) => {
  const port = await freePort();
  // The second company: its server holds the port while the first is asked for it.
  const other = rig(t, { world: { company: { server: { port } } } });
  const served = await other.serve({ port: undefined });
  assert.equal(served.handle.port, port);

  const r = rig(t);
  const child = startCli(r, ["serve", "--root", r.world.root, "--port", String(port)], { env: { FOREMAN_ROOT: "" } });
  const ended = await child.ended;
  assert.deepEqual([ended.code, ownLines(ended.err)], [1, []], "it ended by itself, and said nothing of its own on stderr");
  assert.equal(ended.out, `${JSON.stringify({ ok: false, command: "serve", error: `port ${port} is taken` })}\n`);
  assert.equal(existsSync(r.file(SERVER)), false, "no server.json was written in the root it was given");
  assert.deepEqual(stateFiles(r).filter((name) => name.startsWith("server.json")), []);
  assert.equal(await r.silent(port), false, "the port is still the other server's");

  // The server of the other root lost nothing: its file is its own, and its token still stops it.
  const before = serverFileOf(other);
  assert.deepEqual([before.port, before.pid, before.token], [port, served.handle.pid, served.handle.token]);
  assert.equal(body<Health>(await served.get("/api/health")).ok, true);
  assert.equal(body<{ ok: boolean }>(await served.post("/api/stop", {})).ok, true);
  await until(async () => (await other.silent(port)) && !existsSync(other.file(SERVER)), "the first server to stop by its token");
});
