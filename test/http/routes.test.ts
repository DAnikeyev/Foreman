// Every row of the route table (§6.16), asked once on a company where there is a job, a run, a timer,
// a role and a setting: its status and the shape of its answer. The rows are `ROUTES`: a row that is
// never asked here is named, and so is an ask without a row.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, changeSettings, nextId, recentEvents, VERSION } from "../../src/core/index.ts";
import type { EventRow, Settings, SettingsSection } from "../../src/core/index.ts";
import { execute } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job, JobHandout, JobView } from "../../src/jobs/index.ts";
import { KERNEL_STATE_KEYS, ROUTES } from "../../src/http/index.ts";
import type { Card, Html, RouteDef, StateDocument } from "../../src/http/index.ts";
import type { RunView } from "../../src/pipeline/index.ts";
import type { RoleView } from "../../src/roles/index.ts";
import type { TimerFiring, TimerRow } from "../../src/timers/index.ts";
import { wakeWorkerOf } from "../../src/transports/index.ts";
import type { WakeWorker, WorkerView, WokeOptions } from "../../src/transports/index.ts";
import { usageSummary } from "../../src/usage/index.ts";
import type { UsageSummary } from "../../src/usage/index.ts";
import type { Answer } from "../core/helpers/request.ts";
import { answer, failure, HEALTH, rig } from "./helpers/rig.ts";
import { failedRun, leased, queuedRun, registerTimers, reportPath, scheduleOf, task, todo, waitingRun, writeReport } from "./helpers/rows.ts";
import { stream } from "./helpers/stream.ts";

/** What a harness counted, as a worker gives it with its report (§6.11). */
const USAGE = { model: "m-1", inputTokens: 12000, cachedTokens: 9000, outputTokens: 800, reasoningTokens: 0, costUsd: 0.04 };

/** The keys the response column of §6.16 names: the first group in braces, when it is a list. `{…state document}`, `{…health}` and `{}` name none. */
function keysOf(response: string): string[] {
  const group = /^\{([^}]*)\}/.exec(response)?.[1] ?? "";
  return group === "" || group.startsWith("…") ? [] : group.split(",").map((key) => key.trim());
}

/** A drawer card of the test, as a kernel's own draws a job: it loads the job and says its title. */
function jobDrawer(): Card {
  return {
    slot: "drawer",
    kind: "job",
    load: (ctx, id) => createQueue(ctx).get(id),
    title: (item) => `Job ${(item as Job).id}`,
    render: (context) => `<p>${(context.item as Job).title}</p>` as Html,
  };
}

test("13. every route of the table: its status and the shape of its answer, with a job, a run, a timer, a role and a setting in the ledger", async (t) => {
  const r = await rig(t, { http: { cards: [jobDrawer()] } });
  registerTimers(r);
  changeSettings(r.ctx, r.sections, "queue", { leaseMinutes: 20 });
  // Jobs in every state a row needs.
  const gate = todo(r, "Read the report");
  const forNext = task(r, "Taken by next");
  writeReport(r, forNext);
  const forLease = task(r, "Taken by lease");
  const held = leased(r, "Held by ann", "ann");
  const forPark = task(r, "To park");
  const ended = leased(r, "Done long ago", "ann");
  const endedFile = writeReport(r, ended);
  await r.queue.complete(ended.id, endedFile);
  // Runs in every state a row needs.
  const continued = waitingRun(r, "r-91");
  waitingRun(r, "r-92");
  failedRun(r, "r-93");
  const cancelled = queuedRun(r);
  execute(r.ctx.ledger, "UPDATE stages SET log = ? WHERE runId = ? AND name = 'draft'", ["line one\nline two", cancelled.id]);
  const at = r.at();
  const newest = recentEvents(r.ctx.ledger, 1)[0];

  const asked = new Map<string, () => Promise<void>>();
  /** Asks a row: 200, with `ok`, with the keys its response column names, and with no token in it. */
  const ask = (route: string, make: () => Promise<Answer>, look?: (value: Record<string, unknown>) => void): void => {
    const row = ROUTES.find((one: RouteDef) => `${one.method} ${one.path}` === route);
    assert.ok(row !== undefined, `${route} is a row of the table`);
    asked.set(route, async () => {
      const incoming = await make();
      assert.equal(incoming.status, 200, `${route}: ${incoming.text}`);
      assert.equal(incoming.text.includes(r.handle.token), false, `${route} carries no token`);
      const value = answer<Record<string, unknown>>(incoming);
      for (const key of keysOf(row.response)) assert.equal(key in value, true, `${route}: ${key} is in the answer`);
      await look?.(value);
    });
  };

  ask("GET /api/state", () => r.get("/api/state"), (value) => {
    for (const key of KERNEL_STATE_KEYS) assert.equal(key in value, true, `the state document has ${key}`);
    const state = value as unknown as StateDocument;
    assert.deepEqual(state.app, { pid: process.pid, startedAt: at, uptimeSeconds: 0, root: r.ctx.root, version: VERSION });
    assert.equal(state.now, at);
    assert.equal(typeof state.company.name, "string");
    assert.equal(state.settings.queue.leaseMinutes, 20);
    assert.deepEqual(state.health, HEALTH);
    assert.deepEqual(state.roles.map((role: RoleView) => role.id), ["writer"]);
    assert.equal((state.roles[0] as RoleView).schedule?.id, "role:writer");
    assert.deepEqual(state.timers.map((timer: TimerRow) => timer.id).sort(), ["role:writer", "routine"]);
    assert.equal(state.transport.id, "bridge");
    assert.deepEqual(state.cards, []);
    assert.equal(state.jobs.some((job: JobView) => job.id === forNext.id), true);
    assert.equal(state.jobs.some((job: JobView) => "prompt" in job), false, "a view carries no prompt");
    assert.equal(state.runs.some((run: RunView) => run.id === "r-91" && run.stages.length === 2), true);
    assert.equal(state.events.length > 0, true);
  });
  asked.set("GET /api/health", async () => {
    const value = answer(await r.get("/api/health"));
    assert.deepEqual(value, { ...HEALTH, app: { pid: process.pid, startedAt: at, uptimeSeconds: 0, root: r.ctx.root, version: VERSION }, ok: true });
  });
  asked.set("GET /api/stream", async () => {
    const page = stream(r.handle.port);
    const head = await page.head();
    assert.equal(head.status, 200);
    page.close();
  });
  ask("GET /api/events", () => r.get("/api/events"), async (value) => {
    const events = value.events as EventRow[];
    assert.deepEqual(events[0], newest);
    assert.equal(events.every((event, index) => index === 0 || events[index - 1].id > event.id), true, "newest first");
    const older = answer<{ events: EventRow[] }>(await r.get(`/api/events?before=${newest.id}&limit=2`));
    assert.deepEqual([older.events.length, older.events.every((event) => event.id < newest.id)], [2, true]);
  });
  ask("GET /api/events/{id}", () => r.get(`/api/events/${newest.id}`), (value) => assert.deepEqual(value.event, newest));
  ask("GET /api/jobs", () => r.get("/api/jobs"), (value) => {
    const jobs = value.jobs as JobView[];
    assert.deepEqual(jobs.map((job) => job.id), r.queue.list().map((job) => job.id), "the order of the board");
    assert.equal(jobs.some((job) => "prompt" in job), false);
  });
  ask("GET /api/jobs/{id}", () => r.get(`/api/jobs/${ended.id}`), (value) => {
    const job = value.job as Job;
    assert.deepEqual([job.id, typeof job.prompt, job.result?.file], [ended.id, "string", endedFile]);
  });
  ask("GET /api/runs", () => r.get("/api/runs"), (value) => {
    const runs = value.runs as RunView[];
    assert.deepEqual(runs.map((run) => run.id).sort(), [cancelled.id, "r-91", "r-92", "r-93"].sort());
    assert.equal(runs.every((run) => run.stages.length === 2), true);
  });
  ask("GET /api/runs/{id}", () => r.get(`/api/runs/${cancelled.id}`), (value) => {
    const run = value.run as RunView;
    assert.deepEqual([run.id, run.status, run.stages.length, run.stages[0].logLines], [cancelled.id, "queued", 2, ["line one", "line two"]]);
  });
  asked.set("GET /api/runs/{id}/stages/{stage}/log", async () => {
    const value = answer<{ log: string[] }>(await r.get(`/api/runs/${cancelled.id}/stages/draft/log`));
    assert.deepEqual(value.log, ["line one", "line two"]);
  });
  ask("GET /api/roles", () => r.get("/api/roles"), (value) => {
    // Four tasks of the writer wait at this point: three queued and the one ann holds (§6.19).
    const roles = value.roles as RoleView[];
    assert.deepEqual([roles.length, roles[0].id, roles[0].name, roles[0].schedule?.id, roles[0].queued], [1, "writer", "Writer", "role:writer", 4]);
    assert.equal((roles[0].lastTask as JobView | null)?.id, ended.id, "the newest task, whatever its status");
  });
  ask("GET /api/roles/{id}", () => r.get("/api/roles/writer"), (value) => assert.equal((value.role as RoleView).id, "writer"));
  ask("GET /api/timers", () => r.get("/api/timers"), (value) => assert.deepEqual((value.timers as TimerRow[]).map((timer) => timer.id).sort(), ["role:writer", "routine"]));
  ask("GET /api/timers/{id}", () => r.get("/api/timers/role:writer"), (value) => assert.deepEqual(value.timer, scheduleOf(r)));
  ask("GET /api/settings", () => r.get("/api/settings"), (value) => {
    assert.deepEqual(Object.keys(value.settings as Settings), ["transport", "queue", "worker"]);
    assert.deepEqual((value.sections as SettingsSection[]).map((section) => section.id), ["transport", "queue", "worker"]);
    assert.equal((value.settings as Settings).queue.leaseMinutes, 20);
  });
  ask("GET /api/usage", () => r.get("/api/usage"), async () => {
    // The row gives the query to the view as it is: seven days unless asked otherwise, and one job, one role, one worker when they are named.
    const all = answer<{ usage: UsageSummary }>(await r.get("/api/usage"));
    assert.deepEqual(all.usage, usageSummary(r.ctx, { days: 7 }));
    const one = answer<{ usage: UsageSummary }>(await r.get(`/api/usage?job=${ended.id}&days=3&role=writer&worker=ann`));
    assert.deepEqual(one.usage, usageSummary(r.ctx, { days: 3, jobId: ended.id, role: "writer", worker: "ann" }));
  });
  asked.set("GET /api/drawer/{kind}/{id}", async () => {
    const drawn = answer(await r.get(`/api/drawer/job/${forNext.id}`));
    assert.deepEqual(drawn, { ok: true, kind: "job", id: forNext.id, title: `Job ${forNext.id}`, html: `<p>${forNext.title}</p>` });
  });

  ask("POST /api/jobs/next", () => r.post("/api/jobs/next", { as: "ann" }), (value) => {
    const job = value.job as JobHandout;
    assert.deepEqual([job.id, job.status, job.leasedBy, job.attempts], [forNext.id, "leased", "ann", 1], "the oldest ready task");
    assert.equal("result" in job, false, "a handout has no result");
    assert.equal(typeof job.prompt, "string", "and the whole prompt");
  });
  ask("POST /api/jobs/{id}/lease", () => r.post(`/api/jobs/${forLease.id}/lease`, { as: "ben" }), (value) => {
    const job = value.job as JobHandout;
    assert.deepEqual([job.id, job.status, job.leasedBy], [forLease.id, "leased", "ben"]);
    assert.equal("result" in job, false);
  });
  ask("POST /api/jobs/{id}/done", () => r.post(`/api/jobs/${forNext.id}/done`, { ok: true, file: reportPath(forNext) }), async (value) => {
    assert.deepEqual([(value.job as Job).status, (value.job as Job).result?.file], ["done", reportPath(forNext)]);
    // What the harness counted goes in the body as the JSON itself (§6.11), checked as `--usage` checks it: what is refused is refused before anything is done, and spends no attempt.
    const where = "POST /api/jobs/{id}/done";
    const refusals: [unknown, string][] = [
      [{ ok: false, error: "Not today", usage: USAGE }, `${where}: usage goes with ok true alone`],
      [{ ok: true, file: reportPath(held), usage: { model: "m-1" } }, `${where}: the usage needs inputTokens: a whole number, 0 or more`],
      [{ ok: true, file: reportPath(held), usage: [1, 2] }, `${where}: the usage must be a JSON object with model, inputTokens and outputTokens; it may hold cachedTokens, reasoningTokens and costUsd`],
    ];
    for (const [body, error] of refusals) {
      const refused = await r.post(`/api/jobs/${held.id}/done`, body);
      assert.deepEqual([refused.status, failure(refused)], [400, { ok: false, error }]);
    }
    assert.deepEqual([r.queue.get(held.id)?.status, r.queue.get(held.id)?.attempts], ["leased", 1], "the job is as it was");
    // With the note of a to-do it is refused the same way, and the to-do stays open.
    const onTodo = await r.post(`/api/jobs/${gate.id}/done`, { note: "Read it", usage: USAGE });
    assert.deepEqual([onTodo.status, failure(onTodo)], [400, { ok: false, error: `${where}: usage goes with ok true alone` }]);
    assert.equal(r.queue.get(gate.id)?.status, "open");
    const failed = answer<{ job: Job }>(await r.post(`/api/jobs/${held.id}/done`, { ok: false, error: "Not today" }));
    assert.deepEqual([failed.job.status, failed.job.attempts, failed.job.error], ["queued", 1, "after 1 attempt: Not today"]);
    const noted = answer<{ job: Job }>(await r.post(`/api/jobs/${gate.id}/done`, { note: "Read it" }));
    assert.deepEqual([noted.job.status, noted.job.note], ["done", "Read it"]);
    // Given well, it stands on the row of the attempt and is summed on its own.
    const counted = leased(r, "Done with a usage", "ann");
    const said = answer<{ job: Job }>(await r.post(`/api/jobs/${counted.id}/done`, { ok: true, file: writeReport(r, counted), usage: USAGE }));
    assert.equal(said.job.status, "done");
    const usage = answer<{ usage: UsageSummary }>(await r.get("/api/usage"));
    assert.deepEqual(usage.usage.reported, { attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: 0, costUsd: 0.04 });
    assert.deepEqual(usage.usage.byModel, [{ model: "m-1", attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: 0, costUsd: 0.04 }]);
    assert.deepEqual(usage.usage.byRole.map((one) => one.reported.attempts), [1]);
  });
  // A job a worker holds is not the operator's to stop: the cancel is asked for, and ends at the report.
  ask("POST /api/jobs/{id}/cancel", () => r.post(`/api/jobs/${forLease.id}/cancel`, {}), (value) => assert.deepEqual([(value.job as Job).status, (value.job as Job).cancelRequested], ["leased", true]));
  ask("POST /api/jobs/{id}/park", () => r.post(`/api/jobs/${forPark.id}/park`, {}), (value) => assert.deepEqual([(value.job as Job).status, (value.job as Job).availableAt], ["parked", null]));
  ask("POST /api/jobs/{id}/retry", () => r.post(`/api/jobs/${held.id}/retry`, {}), (value) => {
    const job = value.job as Job;
    assert.deepEqual([job.status, job.attempts, job.availableAt, job.error], ["queued", 0, r.at(), null]);
  });
  ask("POST /api/tasks", () => r.post("/api/tasks", { role: "writer", title: "A new task" }), (value) => {
    assert.deepEqual([(value.job as Job).kind, (value.job as Job).role, (value.job as Job).origin, (value.job as Job).status], ["task", "writer", "operator", "queued"]);
  });
  ask("POST /api/todos", () => r.post("/api/todos", { title: "A new to-do", note: "For the operator" }), (value) => {
    assert.deepEqual([(value.job as Job).kind, (value.job as Job).status, (value.job as Job).origin, (value.job as Job).note, (value.job as Job).role], ["todo", "open", "operator", "For the operator", null]);
  });
  ask("POST /api/roles/{id}/run", () => r.post("/api/roles/writer/run", {}), (value) => {
    assert.deepEqual([(value.job as Job).kind, (value.job as Job).role, (value.job as Job).origin, (value.job as Job).status], ["task", "writer", "role", "queued"]);
  });
  ask("POST /api/timers/{id}", () => r.post("/api/timers/role:writer", { enabled: true }), async (value) => {
    assert.deepEqual([(value.timer as TimerRow).enabled, (value.timer as TimerRow).spec], [true, { kind: "daily", time: "09:00" }]);
    assert.notEqual((value.timer as TimerRow).nextRunAt, null);
    const spec = answer<{ timer: TimerRow }>(await r.post("/api/timers/role:writer", { kind: "weekly", time: "10:30", weekday: 1 }));
    assert.deepEqual([spec.timer.spec, spec.timer.enabled], [{ kind: "weekly", time: "10:30", weekday: 1 }, true]);
    const both = answer<{ timer: TimerRow }>(await r.post("/api/timers/role:writer", { enabled: false, kind: "interval", everyMinutes: 120 }));
    assert.deepEqual([both.timer.spec, both.timer.enabled, both.timer.nextRunAt], [{ kind: "interval", everyMinutes: 120 }, false, null]);
  });
  // A task of the writer waits: the schedule queues no second one (§6.4.7).
  ask("POST /api/timers/{id}/fire", () => r.post("/api/timers/role:writer/fire", {}), (value) => {
    assert.deepEqual(value.firing, { id: "role:writer", dueAt: null, result: { skipped: "a task of the writer role waits already or is with a worker" } } satisfies TimerFiring);
  });
  ask("POST /api/settings/{section}", () => r.post("/api/settings/queue", { leaseMinutes: 25 }), (value) => {
    assert.deepEqual([(value.settings as Settings).queue.leaseMinutes, (value.settings as Settings).queue.attempts], [25, 3]);
  });
  ask("POST /api/runs", () => r.post("/api/runs", { pipeline: "brief" }), async (value) => {
    const run = value.run as RunView;
    assert.deepEqual([run.pipeline, run.status, run.origin, run.stages.length], ["brief", "queued", "operator", 2]);
    // Without a pipeline, the company's first one is started.
    const first = answer<{ run: RunView }>(await r.post("/api/runs", {}));
    assert.deepEqual([first.run.pipeline, first.run.status], ["brief", "queued"]);
  });
  ask("POST /api/runs/{id}/cancel", () => r.post(`/api/runs/${cancelled.id}/cancel`, {}), (value) => {
    assert.deepEqual([(value.run as RunView).status, (value.run as RunView).stages.map((stage) => stage.status)], ["cancelled", ["skipped", "skipped"]]);
  });
  ask("POST /api/runs/{id}/continue", () => r.post("/api/runs/r-91/continue", {}), (value) => {
    assert.equal((value.run as RunView).status, "queued");
    assert.equal(r.queue.get(continued.id)?.status, "done", "the to-do of the gate is done with it");
  });
  ask("POST /api/runs/{id}/reject", () => r.post("/api/runs/r-92/reject", { note: "Not good enough" }), (value) => {
    assert.deepEqual([(value.run as RunView).status, (value.run as RunView).error, (value.run as RunView).stages.map((stage) => stage.status)], ["rejected", "Not good enough", ["done", "rejected"]]);
  });
  ask("POST /api/runs/{id}/retry", () => r.post("/api/runs/r-93/retry", {}), (value) => {
    assert.deepEqual([(value.run as RunView).status, (value.run as RunView).stages.map((stage) => stage.status)], ["queued", ["pending", "pending"]]);
  });
  // The wake is asked on a company that gives the command (§6.12), with a fake in the place of the spawn: this company gives none, and its row refuses (wake.test.ts).
  let wake: WakeWorker = () => Promise.reject(new Error("the wake was not made"));
  const waking = await rig(t, {
    world: { company: { commands: { wake: ["{node}", "company/wakers/wake.mjs", "{root}", "{job}", "{role}"] } } },
    http: { wakeWorker: (id) => wake(id) },
  });
  const started: { file: string; args: string[]; options: WokeOptions }[] = [];
  wake =
    wakeWorkerOf(waking.ctx, {
      spawn: (file, args, options) => {
        started.push({ file, args, options });
        return { pid: 4242, exited: Promise.resolve({ code: 0 }) };
      },
    }) ?? wake;
  asked.set("POST /api/jobs/{id}/wake", async () => {
    const job = task(waking, "Waiting for a worker");
    const incoming = await waking.post(`/api/jobs/${job.id}/wake`, {});
    assert.equal(incoming.status, 200, incoming.text);
    const value = answer<Record<string, unknown>>(incoming);
    assert.deepEqual(keysOf("{ pid }: the process the wake command started"), ["pid"]);
    for (const key of ["pid"]) assert.equal(key in value, true, `pid is in the answer`);
    const last = started.at(-1);
    assert.deepEqual([value.pid, last?.file, last?.args], [4242, process.execPath, ["company/wakers/wake.mjs", waking.ctx.root, job.id, "writer"]]);
    // As a headless transport starts a child (§6.12): no window, no shell, in the root, let go — and then let be.
    assert.deepEqual([last?.options.cwd, last?.options.windowsHide, last?.options.shell, last?.options.detached, last?.options.stdio], [waking.ctx.root, true, false, true, "ignore"]);
    assert.deepEqual({ ...last?.options.env }, { ...process.env });
    // It leases nothing, and it is one line of the log.
    assert.deepEqual([waking.queue.get(job.id)?.status, recentEvents(waking.ctx.ledger, 1)[0]?.kind], ["queued", "job.woken"]);
  });
  asked.set("POST /api/stop", async () => assert.deepEqual(answer(await r.post("/api/stop", {})), { ok: true }));

  // Every row of the table is asked, and no ask is without a row.
  assert.deepEqual([...asked.keys()].sort(), ROUTES.map((row) => `${row.method} ${row.path}`).sort());
  for (const run of asked.values()) await run();

  // The visits of the two workers (§6.13), as the state shows them.
  const state = answer<StateDocument>(await r.get("/api/state"));
  assert.deepEqual(
    state.workers.map((worker: WorkerView) => [worker.name, worker.lastVisitAt]),
    [
      ["ann", r.at()],
      ["ben", r.at()],
    ],
  );
  // Each POST that was answered woke the engine once, and nothing else did. The one exception is the stop, which stopped instead.
  assert.ok(r.posts() >= 21, "the rows of change were asked");
  assert.equal(r.wakes(), r.posts() - r.stops());
  assert.equal(r.stops(), 1);
});

test("a list holds at most what §6.19 says, and a limit that is not a whole number in its range is refused", async (t) => {
  const r = await rig(t);
  for (let index = 0; index < 205; index += 1) {
    addEvent(r.ctx.ledger, { at: r.at(), kind: "settings.changed", message: `settings changed: ${index}` });
    r.queue.enqueue({ id: nextId(r.ctx, "job"), kind: "task", role: "writer", title: `Job ${index}`, prompt: `# Task\n\nDo ${index}.`, task: [`Do ${index}.`], writes: [{ path: "company/reports/writer/<job>.md", shape: "A report" }], origin: "operator" });
  }
  for (let index = 0; index < 55; index += 1) {
    execute(r.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt) VALUES (?, 'brief', 'done', 'operator', ?)", [`r-2${String(index).padStart(2, "0")}`, r.at()]);
  }
  const state = answer<StateDocument>(await r.get("/api/state"));
  assert.deepEqual([state.jobs.length, state.runs.length, state.events.length], [200, 50, 200]);
  /** The length of the one list in the answer to a GET, beside `ok`. */
  const count = async (path: string): Promise<number> => {
    const incoming = await r.get(path);
    assert.equal(incoming.status, 200, path);
    const { ok: _ok, ...rest } = answer<{ ok: true } & Record<string, unknown>>(incoming);
    const lists = Object.values(rest);
    assert.equal(lists.length, 1, `${path}: one list`);
    assert.equal(Array.isArray(lists[0]), true, path);
    return (lists[0] as unknown[]).length;
  };
  assert.equal(await count("/api/jobs"), 200);
  assert.equal(await count("/api/jobs?limit=1"), 1);
  assert.equal(await count("/api/jobs?status=open"), 0);
  assert.equal(await count("/api/runs"), 50);
  assert.equal(await count("/api/runs?limit=200"), 55);
  assert.equal(await count("/api/events"), 200);
  assert.equal(await count("/api/events?limit=500"), 410);
  for (const [path, error] of [
    ["/api/jobs?limit=201", 'limit must be a whole number from 1 to 200 (got "201")'],
    ["/api/jobs?limit=0", 'limit must be a whole number from 1 to 200 (got "0")'],
    ["/api/jobs?limit=x", 'limit must be a whole number from 1 to 200 (got "x")'],
    ["/api/runs?limit=201", 'limit must be a whole number from 1 to 200 (got "201")'],
    ["/api/events?limit=501", 'limit must be a whole number from 1 to 500 (got "501")'],
    ["/api/events?before=0", 'before must be a whole number from 1 up (got "0")'],
    ["/api/events?before=-3", 'before must be a whole number from 1 up (got "-3")'],
    ["/api/jobs?status=banana", 'status must be one of queued, leased, done, failed, cancelled, parked, open (got "banana")'],
    ["/api/jobs?kind=none", 'kind must be one of tick, task, todo (got "none")'],
    ["/api/usage?days=soon", 'days must be a whole number from 0 up (got "soon")'],
  ]) {
    const refused = await r.get(path);
    assert.equal(refused.status, 400, path);
    assert.deepEqual({ ok: false, error: error }, answer<{ ok: false; error: string }>(refused), path);
  }
});
