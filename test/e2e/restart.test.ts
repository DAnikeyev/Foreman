// A restart in the middle of the pass (docs/ARCHITECTURE.md, section 7.14, test 11; R10 of section 6.3.5): a stage is idempotent and a run resumes after a restart.
//
// The first test is the restart as an operator meets it, with real processes: the server is started by the launcher, stopped hard (killed by its pid, as a crash leaves it), and started again. The clock is the machine's own there, and the waits are real.
//
// The second is the same resume on the clock of the test, for the edge a real process cannot hold still: the tick of the interrupted stage is with a worker from before the stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { continueRun, createWorkerSteps, getRun, launcherStart, launcherStop, recentEvents, startRun } from "../../src/index.ts";
import type { LaunchOptions, LaunchResult } from "../../src/index.ts";
import { until } from "../core/helpers/world.ts";
import { AT_THE_GATE, DONE, jobOfStage, kinds, ofTheRun, stages, standing, tickRows, waitRun, waitTick } from "./helpers/pass.ts";
import { alive, body, endProcess, PATIENCE, rig } from "./helpers/rig.ts";
import type { Rig, ServerFile } from "./helpers/rig.ts";

/** The name of the session of the fake worker. */
const SESSION = "session";
/** Where the launcher's files are, relative to the root (section 6.21). */
const SERVER = "company/state/server.json";
const LOG = "company/state/foreman.log";

/** How the run stands while its review is going on: the draft done, the review begun, the gate not reached. */
const IN_REVIEW: readonly (readonly string[])[] = [
  ["draft", "done"],
  ["review", "running"],
  ["release", "pending"],
];

/** A start that went well: when it did not, the test fails with what the start said. */
function started(line: LaunchResult): { address: string; pid: number; opened: boolean; log: string } {
  assert.equal(line.ok, true, `the start failed: ${String(line.error)}`);
  const { address, pid, opened, log } = line;
  assert.deepEqual([typeof address, typeof pid, typeof opened, typeof log], ["string", "number", "boolean", "string"], "the line of a start that went well (section 6.21)");
  return { address: address as string, pid: pid as number, opened: opened as boolean, log: log as string };
}

/** The event `run.resumed` of the log, once it is there. */
async function resumedOf(r: Rig): Promise<{ runId: string | null; message: string }> {
  await until(() => recentEvents(r.ctx.ledger, 200).some((one) => one.kind === "run.resumed"), "the run to be taken up", PATIENCE);
  const found = recentEvents(r.ctx.ledger, 200).find((one) => one.kind === "run.resumed");
  return { runId: found?.runId ?? null, message: found?.message ?? "" };
}

test("11. a restart in the middle of the pass: the server is stopped hard while the run is at review, and started again; the run goes on to waiting at release, and to done", async (t) => {
  const r = rig(t, { machine: true });
  // What the launcher gets when nothing is faked: the real spawn, the real fetch, the real sleep. The page is never opened.
  const launch = (): LaunchOptions => ({ ctx: r.ctx, entry: r.entry });

  // 1. Started as an operator starts it. With `server.port` 0, the port is the one `server.json` names once the server wrote it.
  const first = started(await launcherStart({ ...launch(), quiet: true }));
  // Should the test fail from here on, the server is ended by its pid before the folder goes.
  r.processes.push({ stop: () => endProcess(first.pid) });
  const file: ServerFile = r.serverFile();
  assert.deepEqual([first.address, first.pid, first.opened, first.log], [`http://127.0.0.1:${file.port}`, file.pid, false, LOG]);
  const health = body<{ ok: boolean; app: { pid: number; root: string } }>(await r.get(file.port, "/api/health"));
  assert.deepEqual([health.ok, health.app.pid, health.app.root], [true, first.pid, r.root], "the server says of itself the process the launcher started");

  // 2. A run is started over the page. Its first tick is done by a session; the run is at review, with its tick queued and nobody holding it.
  const id = body<{ run: { id: string } }>(await r.post(file.port, "/api/runs", { pipeline: "brief" }, file.token)).run.id;
  await waitTick(r.ctx, id, "draft");
  assert.deepEqual((await r.session(SESSION)).line?.ok, true);
  const reviewTick = await waitTick(r.ctx, id, "review");
  assert.deepEqual([getRun(r.ctx, id)?.status, getRun(r.ctx, id)?.owner], ["running", first.pid]);
  assert.deepEqual(standing(r.ctx, id), IN_REVIEW);
  assert.deepEqual(
    tickRows(r.ctx, id).map((row) => [row.stage, row.status, row.leasedBy]),
    [
      ["draft", "done", null],
      ["review", "queued", null],
    ],
  );

  // 3. The hard stop: the server is killed by its pid, the one `/api/health` answered. Nothing is left to end the stage, so the rows stand as the server left them.
  assert.equal(alive(first.pid), true);
  process.kill(first.pid, "SIGKILL");
  await until(async () => (await r.silent(file.port)) && !alive(first.pid), "the killed server to be gone", PATIENCE);
  r.processes.pop();
  assert.deepEqual([getRun(r.ctx, id)?.status, getRun(r.ctx, id)?.owner, jobOfStage(r.ctx, id, "review")], ["running", first.pid, reviewTick], "the run stands as the server left it");
  assert.deepEqual([r.serverFile().pid, r.exists(SERVER)], [first.pid, true], "a killed server removes no file of its own");
  assert.equal(recentEvents(r.ctx.ledger, 200).some((one) => one.kind === "run.resumed"), false);

  // 4. Started again: the stale file names a port nothing answers, so a server is started, and it takes the run up (R10).
  const second = started(await launcherStart({ ...launch(), quiet: true }));
  r.processes.push({ stop: () => endProcess(second.pid) });
  assert.deepEqual([second.pid === first.pid, second.opened], [false, false], "a new process, and no page opened");
  const again: ServerFile = r.serverFile();
  assert.deepEqual([second.address, second.pid, again.pid], [`http://127.0.0.1:${again.port}`, second.pid, second.pid]);
  assert.equal(r.read(LOG).split("\n").filter((line) => line.endsWith("by the launcher ---")).length, 2, "each start adds its line to the log");
  assert.deepEqual(await resumedOf(r), { runId: id, message: `run ${id} resumes after a restart: review was interrupted` });
  assert.equal(getRun(r.ctx, id)?.owner, second.pid, "the new server owns the run");

  // The stage that was interrupted is begun again, and it finds the tick that waited from before: no second tick is made, and the stage before is not done again.
  await until(
    () => stages(r.ctx, id)[1]?.status === "running" && stages(r.ctx, id)[1]?.attempts === 2 && stages(r.ctx, id)[1]?.jobId === reviewTick && stages(r.ctx, id)[1]?.error === null,
    "the stage review to be begun again, on its tick of before",
    PATIENCE,
  );
  assert.deepEqual(standing(r.ctx, id), IN_REVIEW);
  assert.deepEqual(
    tickRows(r.ctx, id).map((row) => [row.id, row.stage, row.status, row.attempts]),
    [
      [jobOfStage(r.ctx, id, "draft"), "draft", "done", 1],
      [reviewTick, "review", "queued", 0],
    ],
  );

  // 5. A session does the tick of review: the run is at the gate, and ends by the operator's continue over the page.
  const turn = await r.session(SESSION);
  assert.deepEqual([turn.code, turn.line?.ok, turn.line?.job], [0, true, reviewTick]);
  await waitRun(r.ctx, id, "waiting");
  assert.deepEqual(standing(r.ctx, id), AT_THE_GATE);
  const continued = await r.post(again.port, `/api/runs/${id}/continue`, {}, again.token);
  assert.equal(continued.status, 200);
  await waitRun(r.ctx, id, "done");
  assert.deepEqual(standing(r.ctx, id), DONE);
  assert.deepEqual(
    tickRows(r.ctx, id).map((row) => [row.stage, row.status, row.attempts, row.error]),
    [
      ["draft", "done", 1, null],
      ["review", "done", 1, null],
    ],
    "two ticks: each was done once, and the draft was not made again after the restart",
  );
  assert.deepEqual(kinds(r.ctx, ofTheRun), [
    "run.queued",
    "run.started",
    "run.stage.started",
    "job.created",
    "job.leased",
    "job.done",
    "run.stage.done",
    "run.stage.started",
    "job.created",
    "run.resumed",
    "run.stage.started",
    "job.leased",
    "job.done",
    "run.stage.done",
    "run.stage.started",
    "job.opened",
    "run.stage.waiting",
    "run.waiting",
    "run.stage.done",
    "job.done",
    "run.continued",
    "run.started",
    "run.done",
  ]);

  // 6. Stopped by the launcher, the graceful way: asked over the page with the token of the file, and it ends by itself.
  const stopped = await launcherStop(launch());
  assert.deepEqual(stopped, { ok: true, stopped: second.pid, graceful: true, runs: [] });
  await until(async () => (await r.silent(again.port)) && !alive(second.pid) && !r.exists(SERVER), "the server to be gone, and its file with it", PATIENCE);
  r.processes.pop();
  // The server that was killed said that it started, and never that it stopped: its successor says both.
  assert.deepEqual(kinds(r.ctx, (kind) => kind.startsWith("app.")), ["app.started", "app.started", "app.stopped"]);
  assert.equal(getRun(r.ctx, id)?.status, "done");
});

test("a stop and a start on one ledger: the run is taken up where it stood, the tick a worker held from before is waited for and not made again, and the worker reports it", async (t) => {
  const r = rig(t);
  const first = await r.open({ lookMs: 20 });
  const served = await r.serve({ app: first });
  const run = startRun(first.ctx, { pipeline: "brief", origin: "operator" });
  const id = run.id;

  // The draft is done before the stop, and the run is at review.
  const draftTick = await waitTick(first.ctx, id, "draft");
  first.queue.lease(draftTick, "ann");
  r.write(`company/runs/${id}/draft.md`, "# A draft\n\n## Findings\n\n- One finding, from the one file that was read.\n");
  await first.queue.complete(draftTick, `company/runs/${id}/draft.md`);
  const reviewTick = await waitTick(first.ctx, id, "review");
  // A worker takes the tick of review, and is interrupted before it reports.
  const taken = first.queue.lease(reviewTick, "bob");
  assert.deepEqual([taken.status, taken.leasedBy, taken.attempts], ["leased", "bob", 1]);

  // The server stops, as `foreman stop` stops it: the rows are left as they are (section 6.3.5).
  await served.handle.stop();
  await first.close();
  assert.deepEqual([getRun(r.ctx, id)?.status, getRun(r.ctx, id)?.owner, jobOfStage(r.ctx, id, "review")], ["running", process.pid, reviewTick]);
  assert.equal(r.exists(SERVER), false, "a graceful stop takes its file with it");

  // Started again on the same ledger: the run is taken up at once, and the event says what was interrupted.
  const second = await r.open({ lookMs: 20 });
  await r.serve({ app: second });
  assert.deepEqual(await resumedOf(r), { runId: id, message: `run ${id} resumes after a restart: review was interrupted` });
  await until(() => stages(second.ctx, id)[1]?.status === "running" && stages(second.ctx, id)[1]?.attempts === 2, "the stage review to be begun again", PATIENCE);
  assert.deepEqual(stages(second.ctx, id).map((stage) => [stage.name, stage.status, stage.attempts, stage.jobId, stage.error]), [
    ["draft", "done", 1, draftTick, null],
    ["review", "running", 2, reviewTick, null],
    ["release", "pending", 0, null, null],
  ]);
  assert.deepEqual(
    second.queue
      .list({ kind: "tick", runId: id })
      .map((job) => [job.stage, job.status, job.leasedBy, job.attempts])
      .reverse(),
    [
      ["draft", "done", null, 1],
      ["review", "leased", "bob", 1],
    ],
    "no new tick: the one a worker holds from before is waited for, under its lease",
  );

  // The worker that was interrupted asks again under its name, and is handed the same job: no new lease, no new attempt (section 6.13). Then it reports.
  const handed = createWorkerSteps(second.ctx, second.queue).step({ as: "bob" });
  assert.equal(handed.ok && !handed.stop ? handed.job.id : undefined, reviewTick);
  assert.equal(handed.ok && !handed.stop ? handed.job.attempts : undefined, 1);
  const verdict = `company/runs/${id}/verdict.json`;
  r.write(verdict, '{\n  "verdict": "revise",\n  "reasons": ["The draft has one finding, and a brief needs more than one."]\n}\n');
  const done = await second.queue.complete(reviewTick, verdict);
  assert.equal(done.status, "done");

  // The stage is done by that report, the gate is reached, and the run ends by the operator's continue.
  await waitRun(second.ctx, id, "waiting");
  assert.deepEqual(standing(second.ctx, id), AT_THE_GATE);
  assert.equal(continueRun(second.ctx, second.queue, id).status, "queued");
  await waitRun(second.ctx, id, "done");
  assert.deepEqual(
    stages(second.ctx, id).map((stage) => [stage.name, stage.status, stage.attempts]),
    [
      ["draft", "done", 1],
      ["review", "done", 2],
      ["release", "done", 1],
    ],
    "the stage before the stop began once, the interrupted one twice; and no work was done twice",
  );
  assert.deepEqual(kinds(second.ctx, ofTheRun), [
    "run.queued",
    "run.started",
    "run.stage.started",
    "job.created",
    "job.leased",
    "job.done",
    "run.stage.done",
    "run.stage.started",
    "job.created",
    "job.leased",
    "run.resumed",
    "run.stage.started",
    "job.done",
    "run.stage.done",
    "run.stage.started",
    "job.opened",
    "run.stage.waiting",
    "run.waiting",
    "run.stage.done",
    "job.done",
    "run.continued",
    "run.started",
    "run.done",
  ]);
});
