// A server of an app does the work of the company from end to end (§7.13, tests 9, 10 and 11): a headless
// transport in force has a real child of the shared fake worker program take a job and report it; a run
// started over the page goes on by itself to the gate and past it; and the settings of the page are
// what the queue reads at its next lease. No model is called: the worker is the fake program of the tests.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { changeSettings, iso, recentEvents } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { getRun, stagesOf } from "../../src/pipeline/index.ts";
import type { RunView } from "../../src/pipeline/index.ts";
import type { TransportState } from "../../src/transports/index.ts";
import { until } from "../core/helpers/world.ts";
import { body, rig } from "./helpers/rig.ts";
import type { Rig, Served } from "./helpers/rig.ts";
import { TRANSPORT, TRANSPORTS } from "./helpers/company.ts";

const MINUTE = 60_000;

/** The kinds of the events of the log, oldest first, as another connection reads them. */
const kinds = (r: Rig): string[] => recentEvents(r.world.ctx.ledger, 200).map((one) => one.kind).reverse();

/** The state of the page, as `/api/state` gives it: what a page is shown now (§6.19). */
const stateOf = async (served: Served): Promise<{ transport: TransportState }> => body(await served.get("/api/state"));

test("9. with the headless transport in force, a job is taken and done by the child (the shared fake worker program)", async (t) => {
  const r = rig(t, { world: { transports: TRANSPORTS } });
  const app = await r.open();
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: TRANSPORT });
  const served = await r.serve({ app });

  // A task queued through the page. The transport looks at the queue once a second, so the wait is by the clock of the machine.
  const job = body<{ job: Job }>(await served.post("/api/tasks", { role: "writer", task: "Write the draft." })).job;
  assert.equal(job.status, "queued");
  await until(() => app.queue.get(job.id)?.status === "done", "the child to take the job and to report it", 20_000);

  // The child wrote the file the prompt names, under the root; the prompt it read is kept in the state folder.
  const done = app.queue.get(job.id);
  assert.deepEqual([done?.status, done?.attempts, done?.leasedBy, done?.error, done?.result?.file], ["done", 1, null, null, job.writes[0]]);
  assert.match(readFileSync(r.file(job.writes[0]), "utf8"), /^# Report of the fake worker\n/);
  const prompt = readFileSync(join(app.ctx.paths.prompts, `${job.id}-1.txt`), "utf8");
  assert.match(prompt, /^# Task /);
  assert.ok(prompt.includes(`## The exact files to write. No others.\n- ${job.writes[0]}: `), "the prompt names the file of the task under the section the fake worker reads");

  // The page saw it: the transport in force has no child left and tells of the exit; health, which has the
  // state without the children (§6.20), tells of the exit too, and finds nothing wrong with the transport: the
  // one finding is that the writer has no validator of its own, as in any company without a module for it.
  await until(async () => (await stateOf(served)).transport.running.length === 0, "the page to see the child gone");
  const { transport } = await stateOf(served);
  assert.deepEqual([transport.id, transport.running, transport.lastError], [TRANSPORT, [], null]);
  assert.deepEqual([transport.lastExit?.jobId, transport.lastExit?.code, transport.lastExit?.at], [job.id, 0, iso(r.world.clock.now())]);
  const health = body<{ ok: boolean; transport: TransportState; findings: { code: string }[] }>(await served.get("/api/health"));
  assert.deepEqual([health.ok, health.transport.id, health.transport.lastExit?.code, health.findings.map((one) => one.code)], [true, TRANSPORT, 0, ["role.no-validator"]]);
  assert.deepEqual(kinds(r).filter((kind) => kind.startsWith("job.")), ["job.created", "job.leased", "job.done"]);
  assert.equal(body<{ job: Job }>(await served.get(`/api/jobs/${job.id}`)).job.status, "done");
});

test("10. a run started over HTTP goes on by itself: queued, running, waiting at the operator stage, and continued by POST /api/runs/{id}/continue", async (t) => {
  const r = rig(t);
  const app = await r.open({ lookMs: 20 });
  const served = await r.serve({ app });

  const started = body<{ run: RunView }>(await served.post("/api/runs", { pipeline: "brief" })).run;
  const { id } = started;
  assert.deepEqual([started.status, started.stages.map((stage) => stage.status)], ["queued", ["pending", "pending"]], "queued by the answer itself");
  // The engine claims it and queues the tick of its stage `draft`. The bridge is in force, so no child takes it: a worker would.
  await until(() => getRun(app.ctx, id)?.status === "running" && stagesOf(app.ctx, id)[0]?.jobId !== null, "the engine to claim the run and to queue its tick");
  const tick = stagesOf(app.ctx, id)[0].jobId;
  assert.equal(typeof tick, "string");
  assert.deepEqual(
    body<{ run: RunView }>(await served.get(`/api/runs/${id}`)).run.stages.map((stage) => [stage.name, stage.status]),
    [["draft", "running"], ["approve", "pending"]],
  );

  // A worker takes the tick over the page and reports it (§6.16).
  const taken = body<{ none?: true; job: Job }>(await served.post("/api/jobs/next", { as: "ann" }));
  assert.deepEqual([taken.none, taken.job?.id, taken.job?.kind, taken.job?.runId], [undefined, tick, "tick", id]);
  r.write(taken.job.writes[0], "# A draft\n\nThe draft of the run.\n");
  assert.equal(body<{ job: Job }>(await served.post(`/api/jobs/${tick}/done`, { ok: true, file: taken.job.writes[0] })).job.status, "done");

  // The engine ends the stage and stops at the gate: the run waits, with a to-do for the operator.
  await until(() => getRun(app.ctx, id)?.status === "waiting", "the run to wait at the gate");
  const waiting = body<{ run: RunView }>(await served.get(`/api/runs/${id}`)).run;
  assert.deepEqual(
    waiting.stages.map((stage) => [stage.name, stage.status]),
    [
      ["draft", "done"],
      ["approve", "waiting"],
    ],
  );
  const todo = body<{ job: Job }>(await served.get(`/api/jobs/${waiting.waitingFor}`)).job;
  assert.deepEqual([todo.kind, todo.status, todo.title, todo.parentId], ["todo", "open", "Approve the brief", null]);

  // Continued by the operator over the page: the gate is passed, and the run ends by itself.
  assert.equal(body<{ run: RunView }>(await served.post(`/api/runs/${id}/continue`, {})).run.status, "queued");
  await until(() => getRun(app.ctx, id)?.status === "done" && app.engine.following().length === 0, "the run to end and the engine to let it go");

  // Everything the run did, in order: claimed, its stage done by the tick, the gate reached and its to-do opened,
  // then the gate passed by the operator, the to-do ended with it, and the run claimed again to end (§6.3.8).
  assert.deepEqual(
    kinds(r).filter((kind) => !kind.startsWith("app.")),
    [
      "run.queued",
      "run.started",
      "run.stage.started",
      "job.created",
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
    ],
  );
  const ended = body<{ run: RunView }>(await served.get(`/api/runs/${id}`)).run;
  assert.deepEqual(
    [ended.status, ended.endedAt, ended.error, ended.stages.map((stage) => [stage.name, stage.status])],
    ["done", iso(r.world.clock.now()), null, [["draft", "done"], ["approve", "done"]]],
  );
  assert.equal(app.queue.get(todo.id)?.status, "done", "the to-do of the gate ended with the gate");
  assert.equal(existsSync(r.file(taken.job.writes[0])), true, "the file of the stage is where the pipeline says it is written");
});

test("11. the settings of the page change the queue: POST /api/settings/queue with leaseMinutes changes the next lease", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const served = await r.serve({ app });
  type Settings = { settings: Record<string, Record<string, unknown>> };

  // A lease is as long as the setting in force when it is made (D49).
  const first = body<{ job: Job }>(await served.post("/api/tasks", { role: "writer" })).job;
  const before = body<{ job: Job }>(await served.post(`/api/jobs/${first.id}/lease`, { as: "ann" })).job;
  assert.equal(before.leaseUntil, iso(r.world.clock.now() + 30 * MINUTE));

  assert.deepEqual(body<Settings>(await served.post("/api/settings/queue", { leaseMinutes: 7 })).settings.queue, { attempts: 3, leaseMinutes: 7, backoffMinutes: [1, 5, 15, 60], batchMax: 4 });
  assert.equal(body<Settings>(await served.get("/api/settings")).settings.queue.leaseMinutes, 7, "the page shows it");
  assert.equal(app.queue.limits().leaseMinutes, 7, "and the queue reads it");

  const second = body<{ job: Job }>(await served.post("/api/tasks", { role: "writer" })).job;
  const after = body<{ job: Job }>(await served.post(`/api/jobs/${second.id}/lease`, { as: "bob" })).job;
  assert.equal(after.leaseUntil, iso(r.world.clock.now() + 7 * MINUTE));
  assert.equal(app.queue.get(first.id)?.leaseUntil, iso(r.world.clock.now() + 30 * MINUTE), "a lease made before is not touched");

  // A value the section refuses is refused by the page with the message of the section, and the setting stands.
  const refused = await served.post("/api/settings/queue", { leaseMinutes: 0 });
  assert.deepEqual([refused.status, body<{ ok: false; error: string }>(refused)], [400, { ok: false, error: "settings queue.leaseMinutes: must be a whole number from 1 to 1440 (got 0)" }]);
  assert.equal(app.queue.limits().leaseMinutes, 7);
  assert.equal(recentEvents(r.world.ctx.ledger, 20).filter((one) => one.kind === "settings.changed").length, 1);
});
