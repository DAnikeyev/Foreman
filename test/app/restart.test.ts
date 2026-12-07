// A real start, a hard stop and a restart (§6.21; test 27 of §7.13; R10 of §6.3.5), with the real `spawn`
// and the real server on any free port: a server of the command line is started by the launcher, as an
// operator starts it; a run is at a step that waits; the server is killed by its pid; the next start takes
// the run up where it stood, and the step, run again, ends once the file it waits for is there.
//
// The clock here is the machine's own, and the waits are real: two processes of Node start, and a step of a
// company module waits for a file. No model is called, and no page is opened: the starts are quiet.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { recentEvents, systemClock } from "../../src/core/index.ts";
import { launcherStart, launcherStop } from "../../src/app/index.ts";
import type { LaunchOptions } from "../../src/app/index.ts";
import { getRun, stageLog, stagesOf } from "../../src/pipeline/index.ts";
import { until } from "../core/helpers/world.ts";
import { alive, endProcess, PATIENCE, serverFileOf } from "./helpers/proc.ts";
import { body, rig } from "./helpers/rig.ts";
import { LOG, SERVER, started } from "./helpers/launcher.ts";
import { WAITING, WAIT_PATH } from "./helpers/company.ts";
import { GO_AHEAD } from "./helpers/wait-module.ts";

interface Health {
  ok: boolean;
  app: { pid: number; root: string };
}

/** The clock of the machine, as the world of a test takes one: it moves by itself, and nothing here moves it. */
const machine = (): { now(): number; set(): void; advance(): void } => ({ now: systemClock(), set: () => undefined, advance: () => undefined });

test("27. a real start, a hard stop and a restart, with the real spawn and the real server on a free port: the run is taken up (the event run.resumed) and, the file written, ends done", async (t) => {
  const r = rig(t, { world: { clock: machine(), company: { modules: [WAIT_PATH] }, pipelines: WAITING } });
  r.waiting();
  // What the launcher gets when nothing is faked: the real spawn, the real fetch, the real sleep. The page is never opened.
  const options = (): LaunchOptions => ({ ctx: r.world.ctx, entry: r.entry });

  // 1. Started as an operator starts it. With `server.port` 0, the port is the one `server.json` names once the server wrote it.
  const first = started(await launcherStart({ ...options(), quiet: true }));
  const file = serverFileOf(r);
  assert.deepEqual([first.address, first.pid, first.opened, first.log], [`http://127.0.0.1:${file.port}`, file.pid, false, LOG]);
  // Should the test fail from here on, the server is ended by its pid before the folder goes.
  r.processes.push({ stop: () => endProcess(first.pid) });
  const health = body<Health>(await r.get(file.port, "/api/health"));
  assert.deepEqual([health.ok, health.app.pid, health.app.root], [true, first.pid, r.world.root], "the server says of itself the process the launcher started");

  // 2. A run is started over the page, and is at the step, which waits for a file that is not there.
  const { id } = body<{ run: { id: string } }>(await r.post(file.port, "/api/runs", { pipeline: "wait" }, file.token)).run;
  const atTheStep = (): boolean => getRun(r.world.ctx, id)?.status === "running" && stageLog(r.world.ctx, id, "wait").at(-1) === `waiting for ${GO_AHEAD}`;
  await until(atTheStep, "the run to be at the step that waits", PATIENCE);
  assert.equal(existsSync(r.file(GO_AHEAD)), false);

  // 3. The hard stop: the server is killed by its pid, the one `/api/health` answered. Its file stays, and the run is left as it stood.
  //    The signal is the one no process answers: a plain kill is a term where the system has signals, and a server of Foreman answers
  //    a term as it answers `POST /api/stop`, which would stop it the graceful way and take its file with it.
  assert.equal(alive(first.pid), true);
  process.kill(first.pid, "SIGKILL");
  await until(async () => (await r.silent(file.port)) && !alive(first.pid), "the killed server to be gone");
  assert.deepEqual([getRun(r.world.ctx, id)?.status, getRun(r.world.ctx, id)?.owner, stagesOf(r.world.ctx, id)[0].status], ["running", first.pid, "running"], "nobody is left to end the step: the run stands as the server left it");
  assert.deepEqual([serverFileOf(r).pid, existsSync(r.file(SERVER))], [first.pid, true], "a killed server removes no file of its own");

  // 4. Started again: the stale file names a port nothing answers, so a server is started, and it takes the run up (R10).
  const second = started(await launcherStart({ ...options(), quiet: true }));
  r.processes.push({ stop: () => endProcess(second.pid) });
  assert.deepEqual(["alreadyRunning" in second, second.pid === first.pid, second.opened], [false, false, false], "a new process, and no page opened");
  const again = serverFileOf(r);
  assert.deepEqual([second.address, second.pid, again.pid], [`http://127.0.0.1:${again.port}`, second.pid, second.pid]);
  assert.equal(r.read(LOG).split("\n").filter((line) => line.endsWith("by the launcher ---")).length, 2, "each start adds its line to the log");
  await until(() => recentEvents(r.world.ctx.ledger, 200).some((one) => one.kind === "run.resumed"), "the run to be taken up", PATIENCE);
  const resumed = recentEvents(r.world.ctx.ledger, 200).find((one) => one.kind === "run.resumed");
  assert.deepEqual([resumed?.runId, resumed?.message], [id, `run ${id} resumes after a restart: wait was interrupted`]);
  assert.equal(getRun(r.world.ctx, id)?.owner, second.pid, "the new server owns the run");

  // The step was interrupted, and is run again from its start: it waits for the same file.
  await until(atTheStep, "the run to be at the step again", PATIENCE);
  assert.equal(getRun(r.world.ctx, id)?.status, "running");

  // 5. The file is written: the step ends, and the run with it.
  r.write(GO_AHEAD, "go\n");
  await until(() => getRun(r.world.ctx, id)?.status === "done", "the run to end", PATIENCE);
  assert.deepEqual(
    recentEvents(r.world.ctx.ledger, 200)
      .map((one) => one.kind)
      .reverse()
      .filter((kind) => kind.startsWith("run.")),
    ["run.queued", "run.started", "run.stage.started", "run.resumed", "run.stage.started", "run.stage.done", "run.done"],
    "in the order of the log: the step was begun again after the run was taken up"
  );
  assert.deepEqual(stagesOf(r.world.ctx, id).map((stage) => [stage.status, stage.error]), [["done", null]]);

  // 6. Stopped by the launcher, the graceful way: asked over the page with the token of the file, and it ends by itself.
  const stopped = await launcherStop(options());
  assert.deepEqual(stopped, { ok: true, stopped: second.pid, graceful: true, runs: [] });
  await until(async () => (await r.silent(again.port)) && !alive(second.pid) && !existsSync(r.file(SERVER)), "the server to be gone, and its file with it");
  // The server that was killed said that it started, and never that it stopped: its successor says both.
  assert.deepEqual(
    recentEvents(r.world.ctx.ledger, 200)
      .map((one) => one.kind)
      .reverse()
      .filter((kind) => kind.startsWith("app.")),
    ["app.started", "app.started", "app.stopped"]
  );
  assert.equal(getRun(r.world.ctx, id)?.status, "done");
});
