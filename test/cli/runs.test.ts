// The runs from a terminal (§6.3): started with no server, read, ended and started again, and taken up
// by a server where they stood. `run start` only queues: the engine of a server takes the run up when
// no run is going on, so one started from a command line is lost by nothing (§6.18).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createEngine, createHookRegistry, createStepRegistry, getRun, runView, runViews, stagesOf } from "../../src/pipeline/index.ts";
import type { Engine } from "../../src/pipeline/index.ts";
import { until } from "../core/helpers/world.ts";
import { jobOf, rig, runOf } from "./helpers/rig.ts";

/** The engine of a server on the company of the test: its looks are short, and it logs nothing. */
function server(r: ReturnType<typeof rig>): Engine {
  return createEngine(r.world.ctx, { queue: r.queue, steps: createStepRegistry(), hooks: createHookRegistry(), lookMs: 20, log: () => undefined });
}

/** A run view without the time a stage took so far: a command counts it on the clock of the machine, and the test's queue on its own. */
function lasting(view: unknown): unknown {
  const { stages, ...run } = view as { stages: { ms: unknown }[] };
  return { ...run, stages: stages.map(({ ms: _ms, ...stage }) => stage) };
}

test("13. run start on a company with no server: the line says queued, and nothing takes the run up", async (t) => {
  const r = rig(t);
  const started = await r.run("run", "start");
  assert.equal(started.code, 0);
  const run = runOf(started.line);
  assert.deepEqual(
    [run.id, run.pipeline, run.status, run.origin, run.startedAt, run.endedAt, run.error, run.owner, run.heartbeatAt, run.waitingFor],
    ["r-1", "brief", "queued", "operator", null, null, null, null, null, null],
  );
  assert.deepEqual(r.queue.list(), [], "no tick was queued: no engine runs here");
  // `--pipeline` names one; the first of the file when none is named.
  assert.equal(runOf((await r.run("run", "start", "--pipeline", "release")).line).pipeline, "release");
  const named = await r.run("run", "start", "--pipeline", "nope");
  assert.equal(named.code, 1);
  assert.equal(named.line.error, 'no pipeline "nope": the pipelines are brief, release');
});

test("13b. a run started from the command line is taken up where it stood when a server comes, and again after a restart; a worker on the command line does its tick (§6.3.5, §6.3.13)", async (t) => {
  const r = rig(t);
  const queued = runOf((await r.run("run", "start", "--pipeline", "release")).line);
  assert.equal(queued.status, "queued");

  // The server comes: it claims the run and queues the tick of its first stage.
  const first = server(r);
  await first.start();
  try {
    await until(() => r.queue.list({ kind: "tick" }).length === 1, "the engine to queue the tick of the first stage");
    assert.equal(getRun(r.world.ctx, queued.id)?.status, "running");
  } finally {
    await first.stop();
  }
  // The server stops with the tick still open: the run is left as it is, marked running.
  assert.equal(getRun(r.world.ctx, queued.id)?.status, "running");

  // Another server takes the run up where it stood: the tick from before is waited for and not repeated.
  const second = server(r);
  await second.start();
  try {
    await until(() => second.following().length === 1, "the engine to take the run up");
    // The stage that ran is started again, and waits for the tick from before.
    await until(() => stagesOf(r.world.ctx, queued.id)[0]?.status === "running", "the stage to be started again");
    await until(() => r.queue.list({ kind: "tick" }).length === 1, "the tick of the stage to be there");
    const tick = r.queue.list({ kind: "tick" })[0];
    assert.deepEqual([tick.runId, tick.stage], [queued.id, "draft"]);
    // A worker on the command line does the tick and reports; the engine sees the report and comes to the gate.
    const taken = await r.run("tick", "next", "--as", "ann");
    const job = jobOf(taken.line);
    assert.equal(job.id, tick.id);
    r.write(job.writes[0], "# Draft\n\nThe draft.\n");
    assert.equal((await r.run("tick", "done", job.id, "--ok", job.writes[0])).code, 0);
    await until(() => getRun(r.world.ctx, queued.id)?.status === "waiting", "the run to wait at the gate");
    const waiting = await r.run("run", "show", queued.id);
    assert.deepEqual(
      ((waiting.line.run as { stages: { name: string; status: string }[] }).stages).map((one) => [one.name, one.status]),
      [["draft", "done"], ["approve", "waiting"]],
    );
    // The operator continues the run from the command line: the engine takes it up and it ends.
    assert.equal(runOf((await r.run("run", "continue", queued.id)).line).status, "queued");
    await until(() => getRun(r.world.ctx, queued.id)?.status === "done", "the run to be done");
    assert.deepEqual(r.queue.list({ kind: "todo" }).map((one) => one.status), ["done"]);
    assert.equal(r.queue.list({ kind: "tick" }).length, 1, "one tick was made for the stage, over two servers");
  } finally {
    await second.stop();
  }
});

test("14. run list, run show, run cancel, run continue, run reject, run retry: each with its line and its refusal (§6.3.8 to §6.3.10)", async (t) => {
  const r = rig(t);
  const queued = runOf((await r.run("run", "start")).line).id;
  const cancelled = r.waiting();
  const continued = r.waiting();
  const rejected = r.waiting();
  const retried = r.failed();
  /** The to-do of a run's gate: its note names the run. */
  const gateOf = (id: string): { status: string } => r.queue.list({ kind: "todo" }).find((one) => one.note?.includes(id)) as { status: string };

  const list = await r.run("run", "list");
  assert.deepEqual((list.line.runs as unknown[]).map(lasting), runViews(r.world.ctx).map(lasting));
  assert.deepEqual(Object.keys(list.line), ["ok", "runs"]);
  // The newest first (§6.19): the run a command queued is the newest, for a command reads the clock of the machine and the test's own clock stands.
  assert.deepEqual((list.line.runs as { id: string }[]).map((one) => one.id), [queued, retried, rejected, continued, cancelled]);
  assert.equal(((await r.run("run", "list", "--limit", "2")).line.runs as unknown[]).length, 2);
  const shown = await r.run("run", "show", queued);
  assert.deepEqual({ ok: shown.line.ok, run: lasting(shown.line.run) }, { ok: true, run: lasting(runView(r.world.ctx, getRun(r.world.ctx, queued)!)) });
  assert.deepEqual((shown.line.run as { stages: unknown[] }).stages.map((one) => (one as { status: string }).status), ["pending"], "a run with its stages");
  assert.equal((await r.run("run", "show", "r-nope")).line.error, "no run r-nope");

  // Cancel: a queued run, and one that waits; the to-do of its gate follows.
  const cancel = await r.run("run", "cancel", queued);
  assert.deepEqual([runOf(cancel.line).status, runOf(cancel.line).error], ["cancelled", "cancelled by the operator"]);
  assert.equal((await r.run("run", "cancel", queued)).line.error, `${queued} is cancelled: only a queued, running or waiting run can be cancelled`);
  assert.equal(runOf((await r.run("run", "cancel", cancelled)).line).status, "cancelled");
  assert.equal(gateOf(cancelled).status, "cancelled");

  // Continue: the to-do of the gate is done and the run is queued again, for a server to take up.
  assert.equal(gateOf(continued).status, "open");
  assert.equal(runOf((await r.run("run", "continue", continued)).line).status, "queued");
  assert.equal(gateOf(continued).status, "done");
  assert.equal((await r.run("run", "continue", continued)).line.error, `${continued} is queued, not waiting: only a waiting run can be continued`);

  // Reject: with a note, and without one.
  const reject = await r.run("run", "reject", rejected, "--note", "Not yet: the draft is thin.");
  assert.deepEqual([runOf(reject.line).status, runOf(reject.line).error], ["rejected", "Not yet: the draft is thin."]);
  assert.equal(gateOf(rejected).status, "cancelled");
  const plain = r.waiting();
  assert.equal(runOf((await r.run("run", "reject", plain)).line).error, "rejected by the operator");
  assert.equal((await r.run("run", "reject", continued)).line.error, `${continued} is queued, not waiting: only a waiting run can be rejected`);

  // Retry: a failed run is queued again, from its first stage that is not done.
  const retry = await r.run("run", "retry", retried);
  assert.deepEqual([runOf(retry.line).status, runOf(retry.line).endedAt, runOf(retry.line).error], ["queued", null, null]);
  assert.deepEqual(((await r.run("run", "show", retried)).line.run as { stages: { status: string }[] }).stages.map((one) => one.status), ["pending"]);
  assert.equal((await r.run("run", "retry", queued)).line.error, `${queued} is cancelled: only a failed run can be retried`);
  assert.equal((await r.run("run", "retry", "r-nope")).line.error, "no run r-nope");

  // What the commands left is the ledger alone: the test's own queue, another connection, reads the same.
  assert.deepEqual(
    r.queue.list({ kind: "todo" }).map((one) => one.status).sort(),
    ["cancelled", "cancelled", "cancelled", "done"],
    "a gate for each of the four runs that waited: three rejected or cancelled, and the one that was continued done",
  );
});
