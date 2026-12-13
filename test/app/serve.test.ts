// What `serve` runs (§7.13): the server listens before anything is started,
// says of itself what the launcher reads, stops from each of its roads with nothing left behind, and
// undoes what it started when a step fails on the way. The clock is the test's; a look is 20 ms of the machine.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { test } from "node:test";
import { changeSettings, execute, iso, recentEvents, VERSION } from "../../src/core/index.ts";
import { QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import { getRun, stagesOf, startRun } from "../../src/pipeline/index.ts";
import { transportSettings, WORKER_SETTINGS } from "../../src/transports/index.ts";
import { rejection } from "../core/helpers/check.ts";
import { freePort, sleep, until } from "../core/helpers/world.ts";
import { startServe } from "../../src/app/index.ts";
import type { Module } from "../../src/modules/index.ts";
import { body, rig } from "./helpers/rig.ts";
import type { Answer, Rig } from "./helpers/rig.ts";
import { stateFiles } from "./helpers/rig.ts";
import { openStream } from "./helpers/stream.ts";
import { DESK_PATH, TRANSPORT, TRANSPORTS, WAITING, WAIT_PATH } from "./helpers/company.ts";
import { GO_AHEAD } from "./helpers/wait-module.ts";

const MINUTE = 60_000;
/** The signals that stop a server (§6.21): what the test counts the listeners of. */
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** A pid no process runs under: what an app of a test says of itself, so that a test tells it from its own. */
const PID = 4_000_000;
/** The ids of the cards of the kernel's modules, in the order of the page. */
const CARDS = ["health", "digest", "board", "runs", "queue", "roles", "timers", "usage", "events", "settings"];

interface ServerFile {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  root: string;
  version: string;
}

interface Health {
  ok: boolean;
  app: { pid: number; startedAt: string; uptimeSeconds: number; root: string; version: string };
  transport: { id: string } | null;
  findings: { code: string; message: string }[];
}

/** The kinds of the events of the log, oldest first, as another connection reads them: what another process sees. */
const kinds = (r: Rig): string[] => recentEvents(r.world.ctx.ledger, 100).map((one) => one.kind).reverse();
const serverFile = (r: Rig): ServerFile => JSON.parse(r.read("company/state/server.json")) as ServerFile;
const healthOf = (answer: Answer): Health => JSON.parse(answer.text) as Health;

test("7. startServe on port 0: /api/health answers; server.json is there with the pid, the port and the token; stop() removes it; its port answers no more; the ledger closes", async (t) => {
  const r = rig(t);
  const app = await r.open({ pid: PID });
  const served = await r.serve({ app });
  const { handle } = served;
  const { port } = handle;
  assert.deepEqual([handle.url, handle.pid, handle.transport], [`http://127.0.0.1:${port}`, PID, "bridge"]);

  const health = healthOf(await served.get("/api/health"));
  assert.deepEqual([health.ok, health.app, health.transport], [true, { pid: PID, startedAt: iso(app.ctx.clock()), uptimeSeconds: 0, root: r.world.root, version: VERSION }, { id: "bridge", lastExit: null, lastError: null }]);
  assert.equal((await served.get("/")).status, 200, "the page is served");

  // Written through a temporary file and a rename: one file is there, and nothing beside it.
  assert.deepEqual(serverFile(r), { pid: PID, port, token: handle.token, startedAt: iso(app.ctx.clock()), root: r.world.root, version: VERSION });
  assert.equal(handle.token.length, 48, "24 random bytes in hex");
  // Where the system knows modes, the file is for its owner alone: it carries the token.
  if (process.platform !== "win32") assert.equal(statSync(app.ctx.paths.server).mode & 0o777, 0o600);
  assert.deepEqual(stateFiles(r).filter((name) => name.startsWith("server.json")), ["server.json"]);
  assert.deepEqual(kinds(r), ["app.started"]);
  assert.equal(recentEvents(r.world.ctx.ledger, 100).at(0)?.message, `serve started: pid ${PID}, port ${port}`);

  await handle.stop();
  assert.equal(await r.silent(port), true);
  assert.equal(existsSync(app.ctx.paths.server), false);
  assert.deepEqual(kinds(r), ["app.started", "app.stopped"]);
  assert.equal(recentEvents(r.world.ctx.ledger, 100).at(0)?.message, "serve stopped");
  assert.deepEqual(app.engine.following(), []);

  await app.close();
  assert.equal(app.ctx.ledger.isOpen, false);
  // Nothing holds a file of the folder: Windows removes it.
  await r.close();
  assert.equal(existsSync(r.world.root), false);
});

test("8. startServe with a transport that is not registered: refused with the message that lists them, before it listens: nothing is started", async (t) => {
  const r = rig(t, { world: { transports: TRANSPORTS } });
  const port = await freePort();
  // The setting was written while the transport was registered, and the transport then left the file (§6.23, D82): the setting is read as it is, and only a server can find that nothing answers to it.
  changeSettings(r.world.ctx, [transportSettings(() => true), QUEUE_SETTINGS, WORKER_SETTINGS], "transport", { id: TRANSPORT });
  r.write("company/config/transports.json", JSON.stringify({ transports: {} }));
  const extra: Module = {
    id: "extra",
    title: "Extra",
    transports: [{ id: "extra", title: "Extra", start: () => ({ id: "extra", state: () => ({ id: "extra", running: [], lastExit: null, lastError: null }), stop: async () => undefined }) }],
  };
  const app = await r.open({ modules: [extra], lookMs: 20 });
  await rejection(() => startServe(app, { port }), "config.invalid", `the transport "${TRANSPORT}" is not registered; the registered ones are bridge, extra`);
  assert.equal(await r.silent(port), true, "it never listened");
  assert.equal(existsSync(app.ctx.paths.server), false);
  assert.deepEqual([app.engine.following(), kinds(r).filter((kind) => kind.startsWith("app."))], [[], []], "the engine was never started, and the server wrote no event");
  await app.close();
  assert.equal(app.ctx.ledger.isOpen, false);
});

test("13. a step that ends makes the stream send one change: Engine.onChange through changed()", async (t) => {
  const r = rig(t, { world: { company: { modules: [WAIT_PATH] }, pipelines: WAITING } });
  r.waiting();
  const app = await r.open({ lookMs: 20 });
  const { handle, post } = await r.serve({ app });
  // The engine claims the run and is at the step, which waits for a file: nothing changes until the test writes it.
  const run = startRun(app.ctx, { pipeline: "wait", origin: "operator" });
  await until(() => stagesOf(app.ctx, run.id)[0]?.status === "running", "the engine to start the step");
  const stream = openStream(handle.port);
  t.after(() => stream.close());
  await stream.hello();
  await sleep(150);
  assert.deepEqual([stream.changes(), app.engine.following()], [0, [run.id]], "nothing changed since the stream opened, and nothing is said");

  // The step ends, and the run with it. A look at the ledger cannot be what tells the stream: the write is this
  // process's own, so the version the look compares did not move (§6.17). The engine's listener tells it, once.
  r.write(GO_AHEAD, "go\n");
  await until(() => getRun(app.ctx, run.id)?.status === "done", "the step to end and the run with it");
  await stream.until(1);
  await sleep(150);
  assert.deepEqual([stream.changes(), app.engine.following(), stagesOf(app.ctx, run.id)[0].status], [1, [], "done"], "one change, and no second for the same writes");

  // The other two listeners tell a change made through the page too: the queue's for a to-do, the timers's for a switch.
  assert.equal(body<{ job: { status: string } }>(await post("/api/todos", { title: "A to-do" })).job.status, "open");
  await stream.until(2);
  assert.equal(body<{ timer: { enabled: boolean } }>(await post("/api/timers/role:writer", { enabled: true })).timer.enabled, true);
  await stream.until(3);
  await sleep(150);
  assert.equal(stream.changes(), 3, "one change for each, and none besides");
  // The stage that ended and the run that ended with it are two events of one change: one `change` said them both.
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 20).map((one) => one.kind).reverse(), ["app.started", "run.queued", "run.started", "run.stage.started", "run.stage.done", "run.done", "job.opened", "timer.changed"]);
  stream.close();
});

test("15. a second startServe, by another openApp of the same root, on the port of the first: refused, for a server of the company answers already; the first still answers; the second's engine follows nothing, and its close() does no harm", async (t) => {
  const port = await freePort();
  const r = rig(t, { world: { company: { server: { port } } } });
  const first = await r.open();
  const served = await r.serve({ app: first, port: undefined });
  assert.equal(served.handle.port, port, "the port is the company file's when the options say none");
  const file = serverFile(r);

  const second = await r.open();
  await rejection(() => startServe(second, {}), "app.serve", `a server of this company already answers on port ${port} (process ${process.pid}): stop it first`);
  assert.deepEqual([second.engine.following(), serverFile(r)], [[], file], "nothing of the first was touched");
  assert.equal(stateFiles(r).filter((name) => name.includes(".tmp")).length, 0, "and no temporary file was left");

  assert.equal(healthOf(await served.get("/api/health")).ok, true, "the first still answers");
  await second.close();
  assert.equal(second.ctx.ledger.isOpen, false);

  // The first can still be stopped by its token: its file is its own.
  assert.equal(body<{ ok: boolean }>(await served.post("/api/stop", {})).ok, true);
  await until(async () => await r.silent(port), "the first to stop");
  assert.equal(existsSync(first.ctx.paths.server), false);
});

test("15b. a second startServe on port 0, while the first answers: refused before anything is started, and the first still answers", async (t) => {
  const r = rig(t);
  const first = await r.open();
  const served = await r.serve({ app: first });
  const file = serverFile(r);
  const second = await r.open();
  await rejection(() => startServe(second, {}), "app.serve", `a server of this company already answers on port ${served.handle.port} (process ${process.pid}): stop it first`);
  assert.deepEqual([second.engine.following(), serverFile(r)], [[], file], "nothing of the first was touched");
  assert.equal(healthOf(await served.get("/api/health")).ok, true, "the first still answers");
  await second.close();
  await served.handle.stop();
});

test("16. a transport in force whose start throws (a module of the options adds it): startServe rejects with the error, and nothing is left running", async (t) => {
  const r = rig(t);
  const port = await freePort();
  const broken: Module = {
    id: "broken",
    title: "Broken",
    transports: [{ id: "broken", title: "Broken", start: () => { throw new Error("the transport cannot start"); } }],
  };
  const app = await r.open({ modules: [broken], lookMs: 20 });
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: "broken" });
  await assert.rejects(r.serve({ app, port }), /the transport cannot start/);
  assert.equal(await r.silent(port), true, "its port answers no more");
  assert.equal(existsSync(app.ctx.paths.server), false, "server.json is not there");
  assert.deepEqual([app.engine.following(), kinds(r).filter((kind) => kind.startsWith("app."))], [[], []], "the engine, started before the transport, was stopped again; no event of the server was written");
  assert.deepEqual(SIGNALS.map((signal) => process.listenerCount(signal)), [0, 0, 0], "no signal of a start that failed is left on the process");
  await app.close();
  assert.equal(app.ctx.ledger.isOpen, false, "and close() works");
});

test("the three roads of a stop end in one place, and a stop that is asked again does nothing", async (t) => {
  const r = rig(t);
  // No signal of the process is the server's before one runs, and no timer of one is left once it stopped.
  const heard = (): number => SIGNALS.reduce((sum, signal) => sum + process.listenerCount(signal), 0);
  const signals = heard();
  const before = timeouts();
  const served = await r.serve();
  const { handle } = served;
  // Asked without the token, a stop is refused, and the server goes on.
  assert.equal((await served.post("/api/stop", {}, null)).status, 403);
  assert.equal((await served.post("/api/stop", {}, "not-the-token")).status, 403);
  assert.equal(healthOf(await served.get("/api/health")).ok, true);

  // A signal stops the server as `POST /api/stop` does (§6.21), and the signal is the system's own again afterwards.
  process.emit("SIGINT");
  await until(async () => (await r.silent(handle.port)) && !existsSync(served.app.ctx.paths.server), "the server to stop on the signal");
  await handle.stop();
  assert.equal(heard(), signals);
  assert.equal(existsSync(served.app.ctx.paths.server), false);
  assert.deepEqual(kinds(r), ["app.started", "app.stopped"]);
  await handle.stop();
  assert.deepEqual(kinds(r), ["app.started", "app.stopped"], "a second stop writes nothing");

  // What the page asked is told to whoever waits for the stop; `SIGTERM` is another signal; and `SIGHUP`, the terminal that closes, stops the server — whose worker programs lead sessions of their own, and would outlive the terminal without it (§6.12).
  const again = await r.serve();
  assert.equal(body<{ ok: boolean }>(await again.post("/api/stop", {})).ok, true);
  await until(async () => await r.silent(again.handle.port), "the server to stop on the page's ask");
  await again.handle.stop();
  for (const signal of ["SIGTERM", "SIGHUP"] as const) {
    const next = await r.serve();
    process.emit(signal);
    await until(async () => await r.silent(next.handle.port), `the server to stop on ${signal}`);
    await next.handle.stop();
    assert.equal(await r.silent(next.handle.port), true);
    assert.equal(existsSync(next.app.ctx.paths.server), false);
  }
  assert.deepEqual(kinds(r), ["app.started", "app.stopped", "app.started", "app.stopped", "app.started", "app.stopped", "app.started", "app.stopped"]);
  // Nothing of the four servers is left to hold a process: no timer of a look, of a ping, of the sweep or of the engine.
  assert.equal(timeouts(), before);
});

test("stop() waits for each step, in the reverse of the start: the server goes first, the transport is stopped before the engine, and the rows of the runs are left as they are", async (t) => {
  const r = rig(t);
  /** What the engine follows and whether the port answers, as the transport sees them while it is stopped. */
  let following = (): string[] => [];
  let answers = async (): Promise<boolean> => true;
  const seen: [string, boolean, string[]][] = [];
  const slow: Module = {
    id: "slow",
    title: "Slow",
    transports: [
      {
        id: "slow",
        title: "Slow",
        start: () => ({
          id: "slow",
          state: () => ({ id: "slow", running: [], lastExit: null, lastError: null }),
          // A stop that takes a few turns of the event loop, as the stop of a transport that ends a child does.
          stop: async () => {
            seen.push(["the transport's stop begins", await answers(), following()]);
            await turns(3);
            seen.push(["the transport's stop is over", await answers(), following()]);
          },
        }),
      },
    ],
  };
  const app = await r.open({ modules: [slow], lookMs: 20, pid: PID });
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: "slow" });
  const { handle } = await r.serve({ app });
  following = () => app.engine.following();
  answers = () => r.silent(handle.port);
  const run = startRun(app.ctx, { origin: "operator" });
  await until(() => app.engine.following().length === 1 && app.queue.list({ runId: run.id }).length === 1, "the engine to follow the run, and its tick to be queued");

  await handle.stop();
  assert.deepEqual(seen, [
    ["the transport's stop begins", true, [run.id]],
    ["the transport's stop is over", true, [run.id]],
  ]);
  // Each step is waited for: the stop is over only once the transport's is, and the engine's after it.
  assert.deepEqual([app.engine.following(), existsSync(app.ctx.paths.server)], [[], false]);
  // The rows of the runs are left as they are (§6.3.5): the next engine takes the run up where it stood.
  assert.deepEqual([getRun(app.ctx, run.id)?.status, getRun(app.ctx, run.id)?.owner, app.queue.list({ runId: run.id })[0]?.status], ["running", PID, "queued"]);
});

/** The timers that hold this process up. A server that was stopped leaves none behind. */
function timeouts(): number {
  return process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
}

/** Lets the event loop turn a few times: what was begun in them is done. */
async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise<void>((done) => setImmediate(done));
}

test("the page is given what the company's modules added; and health is the server's: a run it follows is not ownerless, and a gone owner is judged by the engine's limit", async (t) => {
  const r = rig(t, { world: { company: { modules: [DESK_PATH] } } });
  r.desk();
  // Every pid is dead to this app, and a heartbeat a minute old makes an owner gone.
  const app = await r.open({ lookMs: 20, pid: PID, alive: () => false, staleMs: MINUTE });
  const served = await r.serve({ app });

  // The section of the module is on the page, and is changed through it; its slice stands beside the kernel's.
  const settings = body<{ sections: { id: string }[]; settings: Record<string, Record<string, unknown>> }>(await served.get("/api/settings"));
  assert.deepEqual(settings.sections.map((one) => one.id), ["transport", "queue", "worker", "desk"]);
  assert.deepEqual(settings.settings.desk, { depth: 3 });
  assert.deepEqual(body<{ settings: Record<string, Record<string, unknown>> }>(await served.post("/api/settings/desk", { depth: 7 })).settings.desk, { depth: 7 });
  const state = body<Record<string, unknown>>(await served.get("/api/state"));
  assert.deepEqual((state.cards as { id: string }[]).map((one) => one.id), CARDS);
  assert.deepEqual([state.desk, state.usage], [{ jobs: 0 }, { attempts: 0, promptChars: 0, wallMs: 0, byOutcome: { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 0 }, reported: { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null }, byRole: [], byWorker: [], byDay: [], byModel: [] }]);

  // The engine follows the run, so its owner is not looked for; the role the module gave no validator is the one health names.
  const run = startRun(app.ctx, { origin: "operator" });
  await until(() => app.engine.following().length === 1, "the engine to claim the run");
  r.world.clock.advance(2 * MINUTE);
  const followed = healthOf(await served.get("/api/health")).findings.map((one) => one.code);
  assert.equal(followed.includes("run.ownerless"), false);
  assert.deepEqual(followed, ["role.no-validator"]);

  // A run no server here follows, with a heartbeat older than the limit the engine was given: said, with its pid.
  const orphan = "r-orphan";
  execute(r.world.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt, startedAt, owner, heartbeatAt) VALUES (?, 'draft', 'running', 'operator', ?, ?, ?, ?)", [orphan, iso(r.world.clock.now()), iso(r.world.clock.now()), PID + 1, iso(r.world.clock.now() - 2 * MINUTE)]);
  const finding = healthOf(await served.get("/api/health")).findings.find((one) => one.code === "run.ownerless");
  assert.equal(finding?.message, `Run ${orphan} is marked running but its owner is gone (pid ${PID + 1}, last heartbeat ${iso(r.world.clock.now() - 2 * MINUTE)}).`);
});
