// `stop` of the launcher and its probe, with everything they talk to faked (§6.21; tests 22 to 26 of §7.13):
// what `stop` asks and with what token, the runs it names, what it kills when the graceful way does not
// take, and what it never touches; and the port the probe asks. `start` is in launcher.test.ts; a real
// start, a hard stop and a restart are in restart.test.ts, with the real server; and the kills against
// processes of the machine are in launcher-process.test.ts.
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { rejection } from "../core/helpers/check.ts";
import { rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";
import { ADDRESS, asked, fakeLauncher, health, killing, PID, PORT, SERVER, serverFile, TOKEN } from "./helpers/launcher.ts";
import type { Call, Kill, Script } from "./helpers/launcher.ts";

/** A company whose port is the one the fakes answer on. */
const company = (t: Parameters<typeof rig>[0]): Rig => rig(t, { world: { company: { server: { port: PORT } } } });

/** A run by hand in the ledger: in a status that nothing reaches from an empty company. `stage` gives it one stage, in that status. */
function runRow(r: Rig, id: string, status: string, minute: number, stage?: string): void {
  const at = iso(r.world.clock.now() + minute * 1000);
  const going = status === "queued" ? null : at;
  execute(r.world.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt, startedAt, endedAt, owner, heartbeatAt, waitingFor) VALUES (?, 'brief', ?, 'operator', ?, ?, ?, ?, ?, ?)", [
    id,
    status,
    at,
    going,
    status === "done" || status === "failed" ? at : null,
    status === "running" ? PID : null,
    status === "running" ? at : null,
    status === "waiting" ? "j-1" : null,
  ]);
  if (stage !== undefined) {
    execute(r.world.ctx.ledger, "INSERT INTO stages (runId, name, title, position, kind, status, startedAt) VALUES (?, ?, ?, 0, ?, ?, ?)", [id, stage, `The ${stage}`, stage === "approve" ? "operator" : "job", status, at]);
  }
}

test("22. stop when nothing runs: running false; with a stale server.json: the file is removed and said", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  assert.deepEqual([await l.stop(), l.calls, l.spawned], [{ ok: true, running: false }, asked(PORT), []], "nothing is started by a stop");

  serverFile(r, { pid: PID, port: PORT });
  assert.deepEqual([await l.stop(), existsSync(r.file(SERVER))], [{ ok: true, running: false, removed: "a stale server.json" }, false]);

  // Another program holds the port: the file is as stale, and is removed and said the same.
  serverFile(r, { pid: PID, port: PORT });
  l.answer(() => ({ rawText: "<html>A printer is here</html>" }));
  assert.deepEqual([await l.stop(), existsSync(r.file(SERVER))], [{ ok: true, running: false, removed: "a stale server.json" }, false]);

  // With `server.port` 0 there is nothing to ask without a file; with a file, its port is the one asked.
  const z = rig(t);
  const silent = fakeLauncher(z);
  assert.deepEqual([await silent.stop(), silent.calls], [{ ok: true, running: false }, []]);
  serverFile(z, { pid: PID, port: PORT + 100 });
  assert.deepEqual([await silent.stop(), silent.calls, existsSync(z.file(SERVER))], [{ ok: true, running: false, removed: "a stale server.json" }, asked(PORT + 100), false]);
});

test("23. stop when the server answers: POST /api/stop with the token of server.json, and the runs that were active are in the line", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  runRow(r, "r-queued", "queued", 1);
  runRow(r, "r-running", "running", 2, "draft");
  runRow(r, "r-waiting", "waiting", 3, "approve");
  // Ended runs are not active: they are not the launcher's to speak of.
  runRow(r, "r-done", "done", 0);
  runRow(r, "r-failed", "failed", 4, "draft");
  serverFile(r, { pid: PID, port: PORT });
  // The server stops as it is asked, and removes its own file (§7.13): from then on nothing answers.
  let stopping = false;
  l.answer((_port, route) => {
    if (route === "/api/stop") {
      stopping = true;
      rmSync(r.file(SERVER));
      return { ok: true };
    }
    return stopping ? null : health(r.world.root, PID);
  });
  const stop: Call = { port: PORT, route: "/api/stop", method: "POST", headers: { [r.world.ctx.company.tokenHeader]: TOKEN } };
  const line = await l.stop();
  assert.deepEqual(line, {
    ok: true,
    stopped: PID,
    graceful: true,
    runs: [
      { id: "r-queued", status: "queued", stage: null },
      { id: "r-running", status: "running", stage: "draft" },
      { id: "r-waiting", status: "waiting", stage: null },
    ],
  });
  // Asked who it is, asked to stop with the token, and asked once whether it still answers: it did not, so nothing was waited.
  assert.deepEqual([l.calls, l.sleeps, l.spawned, existsSync(r.file(SERVER))], [[...asked(PORT), stop, ...asked(PORT)], [], [], false]);
});

test("24. stop when the graceful way fails: the pid is killed (the fake records it)", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  serverFile(r, { pid: PID, port: PORT });
  const before = r.world.clock.now();
  // The server goes on answering after it was asked to stop: the graceful way does not take.
  const going = (_port: number, route: string): unknown => (route === "/api/stop" ? { ok: true } : health(r.world.root, PID));
  const killed = await killing(async () => {
    const line = await l.stop();
    // It was killed, so its file stays until the launcher removes it: the file is stale from now on, and is said so as a stale one is.
    assert.deepEqual(line, { ok: true, stopped: PID, graceful: false, runs: [], removed: "a stale server.json" });
  }, l, going);
  assert.deepEqual(killed, [[PID, undefined]], "the pid the server named over HTTP, and no other; a term, as `process.kill` gives one");
  // The token was tried first; the server had 10 s of the clock to stop answering, and had not.
  const stops = l.calls.filter((one) => one.route === "/api/stop");
  assert.deepEqual(stops, [{ port: PORT, route: "/api/stop", method: "POST", headers: { [r.world.ctx.company.tokenHeader]: TOKEN } }]);
  assert.equal(r.world.clock.now() - before, 10_000, "the whole of the graceful wait went by, by the clock");
  assert.equal(existsSync(r.file(SERVER)), false);

  // The file names the server and has no token: the graceful way is not tried, and the pid is killed.
  serverFile(r, { pid: PID, port: PORT, token: "" });
  const other = fakeLauncher(r);
  const killedToo = await killing(async () => {
    assert.deepEqual(await other.stop(), { ok: true, stopped: PID, graceful: false, runs: [], removed: "a stale server.json" });
  }, other, going);
  assert.deepEqual([killedToo, other.calls.filter((one) => one.route === "/api/stop").length, existsSync(r.file(SERVER))], [[[PID, undefined]], 0, false]);

  // The file names another process than the server says it is: an answer alone is anybody's who holds the port, so nothing is stopped, and the file is not this server's to remove.
  serverFile(r, { pid: PID + 4, port: PORT, token: TOKEN });
  const stranger = fakeLauncher(r);
  stranger.answer(going);
  assert.deepEqual([await stranger.stop(), stranger.calls], [
    { ok: false, command: "stop", error: `the server on ${ADDRESS} says it is process ${PID} and server.json names process ${PID + 4}: nothing was stopped` },
    asked(PORT),
  ]);
  assert.equal(existsSync(r.file(SERVER)), true);

  // Where the system has signals, that kill is a term, and a server of Foreman answers a term as it answers `POST /api/stop`: with the stop that
  // already failed to end. One that goes on answering is killed with the signal no process answers, and that ends it. The pid is the same both times.
  serverFile(r, { pid: PID, port: PORT });
  const wedged = fakeLauncher(r);
  const at = r.world.clock.now();
  const hard = await killing(async () => {
    assert.deepEqual(await wedged.stop(), { ok: true, stopped: PID, graceful: false, runs: [], removed: "a stale server.json" });
  }, wedged, going, (signal) => signal === "SIGKILL");
  assert.deepEqual(hard, [
    [PID, undefined],
    [PID, "SIGKILL"],
  ]);
  assert.equal(r.world.clock.now() - at, 15_000, "10 s for the graceful way and 5 s after the term, by the clock; after the kill nothing answered, so nothing more was waited");

  // What not even that ends is not said to be ended: the line is an error, with the runs, and the file is left as it is.
  serverFile(r, { pid: PID, port: PORT });
  const stubborn = fakeLauncher(r);
  const still = r.world.clock.now();
  const both = await killing(async () => {
    assert.deepEqual(await stubborn.stop(), {
      ok: false,
      command: "stop",
      error: `the server on ${ADDRESS} still answers after it was killed: it was not stopped`,
      runs: [],
    });
  }, stubborn, going, () => false);
  assert.deepEqual([both, existsSync(r.file(SERVER)), r.world.clock.now() - still], [
    [
      [PID, undefined],
      [PID, "SIGKILL"],
    ],
    true,
    20_000,
  ]);

  // A process the system does not let be ended is said with what the system said (a file without a token names it).
  serverFile(r, { pid: PID, port: PORT, token: "" });
  const denied = fakeLauncher(r);
  denied.answer(() => health(r.world.root, PID));
  const real = process.kill;
  process.kill = (() => {
    throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
  }) as typeof process.kill;
  try {
    await rejection(() => denied.stop(), "app.stop", `process ${PID} could not be stopped: kill EPERM`);
  } finally {
    process.kill = real;
  }

  // The server says no pid of its own: nothing is stopped, for there is nothing that may be killed.
  const mute = fakeLauncher(r);
  mute.answer(() => ({ ok: true, app: { root: r.world.root } }));
  assert.deepEqual([await mute.stop(), mute.calls.filter((one) => one.route === "/api/stop").length], [
    { ok: false, command: "stop", error: `the server on ${ADDRESS} did not say which process it is: nothing was stopped` },
    0,
  ]);
});

test("25. stop when another company's server answers: nothing is stopped", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  const other = `${r.world.root}-another`;
  serverFile(r, { pid: PID, port: PORT });
  const killed = await killing(async () => {
    const line = await l.stop();
    assert.deepEqual(line, { ok: false, command: "stop", error: `port ${PORT} is held by Foreman of another company (${other}): nothing was stopped` });
  }, l, () => health(other, PID));
  // It was asked who it is, and no more: not asked to stop, not killed; and the file of this company is left as it was.
  assert.deepEqual([killed, l.calls, l.sleeps, existsSync(r.file(SERVER))], [[], asked(PORT), [], true]);
});

test("26. launcherProbe gives the port it asked and the JSON that answered, null for the answer when nothing did; with server.port 0 and no server.json, the port is null and nothing is asked", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  const answer = health(r.world.root, PID);
  l.answer(() => answer);
  assert.deepEqual([await l.probe(), l.calls, l.spawned, l.sleeps], [{ port: PORT, answer }, asked(PORT), [], []], "asked once, and nothing else");
  l.silence();
  assert.deepEqual(await l.probe(), { port: PORT, answer: null });
  // Another program answers: it is said as it is, and not as silence.
  l.answer(() => ({ rawText: "<html>A printer is here</html>" }));
  assert.deepEqual(await l.probe(), { port: PORT, answer: { ok: true } });
  l.answer(() => ({ httpStatus: 503 }));
  assert.deepEqual(await l.probe(), { port: PORT, answer: { ok: false } });

  const z = rig(t);
  const silent = fakeLauncher(z);
  assert.deepEqual([await silent.probe(), silent.calls], [{ port: null, answer: null }, []]);
  // A file that is there names the port to ask.
  serverFile(z, { pid: PID, port: PORT + 100 });
  assert.deepEqual([await silent.probe(), silent.calls], [{ port: PORT + 100, answer: null }, asked(PORT + 100)]);
});

