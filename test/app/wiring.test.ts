// The wiring of the command line, through the real `deps` (§7.13, tests 29, 30 and 31): what `extensions`
// reads of a company and that it leaves nothing open; that the four others act on the root they are given
// and on no other; and, at the end, the commands themselves with the real wiring, as an operator runs them.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deps } from "../../src/app/wiring.ts";
import { runCli } from "../../src/cli/index.ts";
import type { CliIo } from "../../src/cli/index.ts";
import { recentEvents } from "../../src/core/index.ts";
import { rejection } from "../core/helpers/check.ts";
import { makeTempDir, removeDir, until } from "../core/helpers/world.ts";
import { alive, endProcess, PATIENCE } from "./helpers/proc.ts";
import { body, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";
import { stateFiles } from "./helpers/rig.ts";
import { COMPANY, DESK_MODULE, DESK_PATH, TRANSPORT, TRANSPORTS } from "./helpers/company.ts";
import { LOG, SERVER, started } from "./helpers/launcher.ts";

interface ServerFile {
  pid: number;
  port: number;
  token: string;
}

/**
 * A company made by hand, with a config as the tests give it and files under its root, and with nothing
 * else open on it: whether its folder can be removed after a call is for that call alone to answer.
 */
function bare(t: Parameters<typeof rig>[0], company: Record<string, unknown>, files: Record<string, string> = {}): string {
  const root = makeTempDir("foreman-app-");
  t.after(() => removeDir(root));
  const write = (path: string, text: string): void => {
    mkdirSync(join(root, ...path.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(root, ...path.split("/")), text, "utf8");
  };
  write("company/config/company.json", JSON.stringify({ name: COMPANY, server: { port: 0 }, ...company }));
  mkdirSync(join(root, "company", "modules"), { recursive: true });
  for (const [path, text] of Object.entries(files)) write(path, text);
  return root;
}

/** What a company holds that a call on another could touch: the file of its server, the files of its state, and its events. */
const held = (r: Rig): unknown[] => [
  existsSync(r.file(SERVER)) ? r.read(SERVER) : null,
  stateFiles(r).filter((name) => !name.startsWith("foreman.db")),
  recentEvents(r.world.ctx.ledger, 500).map((one) => [one.kind, one.message]),
];

test("29. extensions(root) on a company with a module: the sections, the health checks, the validators and the report handlers that the module registered, and the roles of those validators", async (t) => {
  assert.ok(deps.extensions, "the wiring is there");
  const root = bare(t, { modules: [DESK_PATH] });
  copyFileSync(DESK_MODULE, join(root, ...DESK_PATH.split("/")));
  const extensions = await deps.extensions(root);

  // What the module registered, as the command line needs it (§7.11): the kernel's sections are not among them.
  assert.deepEqual(extensions.settingsSections().map((one) => one.id), ["desk"]);
  assert.deepEqual(extensions.settingsSections()[0].fields.map((one) => one.key), ["depth"]);
  assert.deepEqual(extensions.healthChecks().map((one) => [one.code, one.severity]), [["desk.quiet", "info"]]);
  assert.deepEqual(extensions.validatedRoles(), ["writer"], "the editor has no validator of its own");
  assert.equal(typeof extensions.validators().get("writer"), "function");
  assert.equal(extensions.validators().get("editor"), undefined);
  assert.deepEqual(extensions.reportHandlers().map((one) => one.heading), ["Follow-ups"]);
  assert.deepEqual(extensions.transportIds(), ["bridge"], "no transports.json: the bridge alone");

  // What was read is not tied to the app that read it: the lists are copies, and the validator and the handler work on any context.
  extensions.settingsSections().push(extensions.settingsSections()[0]);
  assert.deepEqual(extensions.settingsSections().map((one) => one.id), ["desk"], "a list given out is a copy: what a command does with it changes nothing");

  // A second call works as the first did; and nothing stays open: the ledger goes, on Windows too.
  assert.deepEqual((await deps.extensions(root)).healthChecks().map((one) => one.code), ["desk.quiet"]);
  await removeDir(root);
  assert.equal(existsSync(root), false);

  // A company with a `transports.json` and no module: the three lists are empty, the validators know no role, and the ids are the file's.
  const plain = bare(t, {}, { "company/config/transports.json": JSON.stringify(TRANSPORTS) });
  const none = await deps.extensions(plain);
  assert.deepEqual([none.settingsSections(), none.healthChecks(), none.reportHandlers(), none.validatedRoles(), none.validators().roles(), none.transportIds()], [[], [], [], [], [], ["bridge", TRANSPORT]]);
  await removeDir(plain);
  assert.equal(existsSync(plain), false);
});

test("30. serve, launcher.start, launcher.stop and launcher.probe act on the root they are given: with a second company beside the first, nothing of the first is read, written, started or stopped; a probe with server.port 0 and no server.json gives port null and asks nothing", async (t) => {
  // The first company, with a server of its own that runs throughout.
  const first = rig(t);
  const served = await first.serve();
  const before = held(first);
  assert.deepEqual([before[0] !== null, await first.silent(served.handle.port)], [true, false]);

  // The second, beside it: a port of 0 and no `server.json`. There is nothing to ask, so nothing is asked.
  const second = rig(t);
  assert.ok(deps.serve && deps.launcher && deps.extensions, "the wiring is there");
  assert.deepEqual([await deps.launcher.probe(second.world.root), held(first)], [{ port: null, answer: null }, before]);

  // `serve` on the second: a server of this process on it alone. The first is asked nothing and told nothing.
  const serving = await deps.serve(second.world.root, { port: 0 });
  const file = JSON.parse(second.read(SERVER)) as ServerFile;
  assert.deepEqual([serving.address, serving.port, serving.pid, file.port, /^[0-9a-f]{48}$/.test(file.token)], [`http://127.0.0.1:${serving.port}`, serving.port, process.pid, serving.port, true]);
  // Should the test fail from here on, that server stops by the token of its file before the folder goes.
  second.processes.push({
    stop: async () => {
      await second.post(serving.port, "/api/stop", {}, file.token).catch(() => undefined);
      await serving.done;
    },
  });
  assert.deepEqual([held(first), existsSync(first.file(LOG))], [before, false], "the first was not written to, and no log was started in it");
  assert.equal(body<{ ok: boolean }>(await served.get("/api/health")).ok, true, "the server of the first still answers");
  assert.deepEqual((await deps.launcher.probe(second.world.root)).port, serving.port, "a probe of the second finds its server, and not the first's");

  // Stopped by its own token, the one in its file: `done` resolves when the server has stopped and its app is closed, and nothing of it stays behind.
  assert.equal(body<{ ok: boolean }>(await second.post(serving.port, "/api/stop", {}, file.token)).ok, true);
  await serving.done;
  assert.deepEqual([existsSync(second.file(SERVER)), held(first)], [false, before]);

  // `launcher.start` on the second: a server of the machine, detached, on the second alone; `--quiet`, so no page is opened.
  const launched = started(await deps.launcher.start(second.world.root, { quiet: true }));
  second.processes.push({ stop: () => endProcess(launched.pid) });
  const its = JSON.parse(second.read(SERVER)) as ServerFile;
  assert.deepEqual([launched.address, launched.opened, launched.log, launched.pid === process.pid, alive(launched.pid), its.pid], [`http://127.0.0.1:${its.port}`, false, LOG, false, true, launched.pid]);
  assert.equal(existsSync(first.file(LOG)), false, "no server was started for the first");
  // A probe of the second finds the server the launcher started there, by the port of its file; a probe of the first, its own.
  const answer = body<{ ok: boolean; app: { pid: number; root: string } }>(await second.get(its.port, "/api/health"));
  assert.deepEqual([await deps.launcher.probe(second.world.root), answer.ok, answer.app.pid, answer.app.root], [{ port: its.port, answer }, true, launched.pid, second.world.root]);
  const ofFirst = await deps.launcher.probe(first.world.root);
  assert.deepEqual([ofFirst.port, (ofFirst.answer as { app: { pid: number; root: string } }).app.pid, (ofFirst.answer as { app: { root: string } }).app.root], [served.handle.port, process.pid, first.world.root]);
  assert.deepEqual(held(first), before, "and still nothing of the first was written to");

  // `launcher.stop` on the second: the server of the second, and only that one.
  const stopped = await deps.launcher.stop(second.world.root);
  assert.deepEqual(stopped, { ok: true, stopped: launched.pid, graceful: true, runs: [] });
  await until(async () => !alive(launched.pid) && !existsSync(second.file(SERVER)), "the server of the second to be gone, and its file with it", PATIENCE);
  assert.deepEqual([held(first), await first.silent(served.handle.port), (await served.get("/api/health")).status], [before, false, 200], "the first was not stopped");

  // With its server gone and `server.port` 0, there is nothing to ask of the second again.
  assert.deepEqual(await deps.launcher.probe(second.world.root), { port: null, answer: null });
  assert.equal(body<{ ok: boolean }>(await served.post("/api/stop", {})).ok, true);
  await until(async () => await first.silent(served.handle.port), "the server of the first to stop by its own token");
});

test("31. extensions(root) on a company whose module throws when imported: it rejects with company/modules/{path}: …, and nothing stays open", async (t) => {
  assert.ok(deps.extensions, "the wiring is there");
  const root = bare(t, { modules: ["company/modules/boom.ts"] }, { "company/modules/boom.ts": "throw new Error(\"the module threw when imported\");\n" });
  const refused = await rejection(() => deps.extensions!(root), "config.invalid", /^company\/modules\/boom\.ts: the module threw when imported$/);
  assert.equal(refused.cause instanceof Error, true, "what the module threw is kept under the refusal");
  // Nothing stays open of a company whose app was refused: the ledger goes, on Windows too.
  await removeDir(root);
  assert.equal(existsSync(root), false);
});

test("the commands with the real wiring, as an operator runs them: start --quiet, status and stop; and serve, whose line is out when the server listens and whose command ends with 0 once the server stopped", async (t) => {
  const r = rig(t);
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
  };
  const run = (...argv: string[]): Promise<number> => runCli([...argv, "--root", r.world.root], deps, io);
  const line = (): Record<string, unknown> => JSON.parse(out[0]) as Record<string, unknown>;

  // No server runs: `status` says so from the ledger alone, and asks no port (§2.4).
  assert.equal(await run("status"), 0);
  assert.deepEqual([out.length, line()], [
    1,
    {
      ok: true,
      running: false,
      address: null,
      app: null,
      counts: { queued: 0, parked: 0, leased: 0, open: 0, runs: { queued: 0, running: 0, waiting: 0 } },
      health: { status: "ok", problems: 0, warnings: 0 },
    },
  ]);

  // `start --quiet`: a server of the machine, and no page.
  out.length = 0;
  assert.equal(await run("start", "--quiet"), 0);
  const started = line();
  assert.deepEqual([out.length, started.ok, started.opened, started.log, "alreadyRunning" in started], [1, true, false, LOG, false]);
  const pid = started.pid as number;
  r.processes.push({ stop: () => endProcess(pid) });
  assert.equal(alive(pid), true);

  // `status` finds it, by the port of `server.json`.
  out.length = 0;
  assert.equal(await run("status"), 0);
  const app = line().app as { pid: number; root: string };
  assert.deepEqual([line().running, line().address, app.pid, app.root], [true, started.address, pid, r.world.root]);

  // `stop`: the graceful way, and the line of §6.21.
  out.length = 0;
  assert.equal(await run("stop"), 0);
  assert.deepEqual([out.length, line()], [1, { ok: true, stopped: pid, graceful: true, runs: [] }]);
  await until(async () => !alive(pid) && !existsSync(r.file(SERVER)), "the server to be gone, and its file with it", PATIENCE);

  // `start` again says nothing runs, as `stop` did: each asks the port itself.
  out.length = 0;
  assert.equal(await run("stop"), 0);
  assert.deepEqual(line(), { ok: true, running: false });

  // `serve` in this process: its line is out when the server listens, and the command stays as long as the server does.
  out.length = 0;
  let ended: number | undefined;
  const serving = run("serve", "--port", "0").then((code: number) => {
    ended = code;
  });
  await until(() => out.length === 1, "the line of serve", PATIENCE);
  const served = line();
  const port = served.port as number;
  assert.deepEqual([served, ended, err], [{ ok: true, address: `http://127.0.0.1:${port}`, port, pid: process.pid }, undefined, []]);
  assert.equal(body<{ ok: boolean }>(await r.get(port, "/api/health")).ok, true);
  assert.equal(body<{ ok: boolean }>(await r.post(port, "/api/stop", {}, (JSON.parse(r.read(SERVER)) as ServerFile).token)).ok, true);
  await serving;
  assert.deepEqual([ended, out.length, err, existsSync(r.file(SERVER))], [0, 1, [], false], "it ended with 0 by itself, with nothing more printed and nothing on stderr");
});
