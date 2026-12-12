// What the rows of change refuse, and what they note before they refuse (§6.16). A refusal changes
// nothing and wakes nobody: the page and the command line go through one door, and the door's
// message is the function's own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextId, Refusal } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import type { StateDocument } from "../../src/http/index.ts";
import { wakeWorkerOf } from "../../src/transports/index.ts";
import type { WakeWorker } from "../../src/transports/index.ts";
import { answer, failure, rig } from "./helpers/rig.ts";
import { leased, queuedRun, task, todo } from "./helpers/rows.ts";

test("14. a route's refusal: POST /api/runs/{id}/continue on a run that is not waiting gives 409 with the message, and wakes nobody", async (t) => {
  const r = await rig(t);
  const run = queuedRun(r);
  const refused = await r.post(`/api/runs/${run.id}/continue`, {});
  assert.equal(refused.status, 409);
  assert.deepEqual(failure(refused), { ok: false, error: `${run.id} is queued, not waiting: only a waiting run can be continued` });

  // The other refusals are the functions' own, each with its status.
  const job = task(r, "A task");
  const held = leased(r, "Held by ann", "ann");
  const cases: [string, unknown, number, string][] = [
    ["/api/jobs/j-99/cancel", {}, 404, "no job j-99"],
    [`/api/jobs/${job.id}/park`, { note: "no" }, 400, `POST /api/jobs/{id}/park: unknown field "note": the fields are none`],
    [`/api/jobs/${held.id}/retry`, {}, 409, `${held.id} is leased: only a queued, parked or failed task can be retried`],
    [`/api/jobs/${held.id}/park`, {}, 409, `${held.id} is with ann: wait for its report, or cancel it`],
    ["/api/tasks", { role: "nobody" }, 404, 'no role "nobody": the roles are writer'],
    ["/api/tasks", { role: "writer", extra: 1 }, 400, 'POST /api/tasks: unknown field "extra": the fields are role, task, title, parent, as'],
    ["/api/todos", { title: 7 }, 400, "POST /api/todos: title must be text (got 7)"],
    ["/api/roles/nobody/run", {}, 404, 'no role "nobody": the roles are writer'],
    ["/api/timers/nope", {}, 404, "no timer nope: the timers are none"],
    ["/api/timers/nope/fire", {}, 404, "no timer nope: the timers are none"],
    ["/api/settings/nowhere", { a: 1 }, 404, 'no settings section "nowhere": the sections are transport, queue, worker'],
    // A field nobody defined, and one of the wrong shape: the settings' own messages, each naming what to give.
    ["/api/settings/queue", { nope: 1 }, 400, 'settings queue: unknown field "nope": the fields are attempts, leaseMinutes, backoffMinutes, batchMax'],
    ["/api/settings/queue", { leaseMinutes: 0 }, 400, "settings queue.leaseMinutes: must be a whole number from 1 to 1440 (got 0)"],
    ["/api/runs/nothing", {}, 404, "no route: POST /api/runs/nothing"],
    [`/api/runs/${run.id}/reject`, { note: "No" }, 409, `${run.id} is queued, not waiting: only a waiting run can be rejected`],
    [`/api/runs/${run.id}/retry`, {}, 409, `${run.id} is queued: only a failed run can be retried`],
    ["/api/runs", { pipeline: "nope" }, 404, 'no pipeline "nope": the pipelines are brief'],
    ["/api/stop", { now: true }, 400, 'POST /api/stop: unknown field "now": the fields are none'],
  ];
  for (const [path, body, status, error] of cases) {
    const incoming = await r.post(path, body);
    assert.equal(incoming.status, status, `${path}: ${incoming.text}`);
    assert.deepEqual(failure(incoming), { ok: false, error }, path);
  }
  // A refused POST changed nothing and woke nobody; the server was not asked to stop.
  assert.equal(r.queue.get(job.id)?.status, "queued");
  assert.equal(r.queue.get(held.id)?.status, "leased");
  assert.equal(r.wakes(), 0);
  assert.equal(r.stops(), 0);
  assert.equal(r.posts(), 0);
  // The rows that read refuse the same way: an id nobody has is 404 with the function's message.
  for (const [path, error] of [
    ["/api/jobs/j-99", "no job j-99"],
    ["/api/runs/nothing", "no run nothing"],
    [`/api/runs/${run.id}/stages/nothing/log`, `no stage nothing in run ${run.id}`],
    ["/api/roles/nobody", 'no role "nobody": the roles are writer'],
    ["/api/timers/nope", "no timer nope: the timers are none"],
    ["/api/events/abc", "no event abc"],
    ["/api/events/999999", "no event 999999"],
    ["/api/nothing", "no route: GET /api/nothing"],
    ["/jobs", "no route: GET /jobs"],
  ] as const) {
    const incoming = await r.get(path);
    assert.equal(incoming.status, 404, path);
    assert.deepEqual(failure(incoming), { ok: false, error }, path);
  }
});

test("POST /api/jobs/next with nothing ready answers { none: true }; a filter is read, and a wrong body is refused", async (t) => {
  const r = await rig(t);
  todo(r, "A to-do is never leased");
  const parked = task(r, "Parked");
  r.queue.park(parked.id);
  const nothing = answer<{ none: true }>(await r.post("/api/jobs/next", { as: "ann" }));
  assert.deepEqual(nothing, { ok: true, none: true });
  assert.equal("job" in nothing, false);
  assert.deepEqual(r.workers().map((worker) => worker.name), ["ann"], "the visit is noted, though nothing was handed out");

  // A task is ready: a filter for what is not there finds nothing, and the right one finds it.
  const ready = task(r, "Ready");
  assert.deepEqual(answer(await r.post("/api/jobs/next", { as: "ben", kind: "tick" })), { ok: true, none: true });
  assert.deepEqual(answer(await r.post("/api/jobs/next", { as: "ben", role: "nobody" })), { ok: true, none: true });
  const taken = answer<{ job: Job }>(await r.post("/api/jobs/next", { as: "ben", kind: "task", role: "writer" }));
  assert.equal(taken.job.id, ready.id);
  assert.equal(taken.job.leasedBy, "ben");
  assert.equal("none" in taken, false);

  for (const [body, error] of [
    [{ as: "ann", kind: "todo" }, 'POST /api/jobs/next: kind must be "tick" or "task" (got "todo")'],
    [{ as: "  " }, "POST /api/jobs/next: as must be the name of a worker, and not blank: every job is leased to a name"],
    [{}, "POST /api/jobs/next: as must be text (got undefined)"],
    [{ as: 3 }, "POST /api/jobs/next: as must be text (got 3)"],
    [{ as: "ann", role: 4 }, "POST /api/jobs/next: role must be text (got 4)"],
    [{ as: "ann", more: true }, 'POST /api/jobs/next: unknown field "more": the fields are as, role, kind'],
  ] as const) {
    const refused = await r.post("/api/jobs/next", body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.deepEqual(failure(refused), { ok: false, error }, JSON.stringify(body));
  }
  // A lease of a job that is not there is refused, and the visit is noted all the same.
  const gone = await r.post("/api/jobs/j-99/lease", { as: "cid" });
  assert.equal(gone.status, 404);
  assert.deepEqual(failure(gone), { ok: false, error: "no job j-99" });
  assert.deepEqual(
    r.workers().map((worker) => [worker.name, worker.holding]),
    [
      ["ann", []],
      ["ben", [ready.id]],
      ["cid", []],
    ],
  );
});

test("24. POST /api/jobs/next notes the visit of as, and so does POST /api/jobs/{id}/lease (§6.13)", async (t) => {
  const r = await rig(t);
  const job = task(r, "To take");
  await r.post("/api/jobs/next", { as: "ann" });
  // Refused, since ann holds the job: the visit is noted before the lease is asked for.
  const again = await r.post(`/api/jobs/${job.id}/lease`, { as: "ben" });
  assert.equal(again.status, 409);
  assert.deepEqual(
    r.workers().map((worker) => [worker.name, worker.lastVisitAt, worker.holding]),
    [
      ["ann", r.at(), [job.id]],
      ["ben", r.at(), []],
    ],
  );
  // And the board shows them, as the state document is built by the server.
  const state = answer<{ workers: { name: string; lastVisitAt: string }[] }>(await r.get("/api/state"));
  assert.deepEqual(
    state.workers.map((worker) => [worker.name, worker.lastVisitAt]),
    [
      ["ann", r.at()],
      ["ben", r.at()],
    ],
  );
  // A wrong `as` on either row is refused before anything is written: no visit of a blank name is noted.
  // The message names the row as the table writes it, so that the page finds the row by its shape.
  for (const [path, row] of [
    ["/api/jobs/next", "/api/jobs/next"],
    [`/api/jobs/${job.id}/lease`, "/api/jobs/{id}/lease"],
  ] as const) {
    const refused = await r.post(path, { as: "" });
    assert.equal(refused.status, 400, path);
    assert.deepEqual(failure(refused), { ok: false, error: `POST ${row}: as must be the name of a worker, and not blank: every job is leased to a name` });
  }
  assert.deepEqual(r.workers().map((worker) => worker.name), ["ann", "ben"]);
});

test("26. POST /api/jobs/{id}/done on a task with a body without ok: 400 with the message of §6.16, before anything is done", async (t) => {
  const r = await rig(t);
  const taskJob = leased(r, "A task", "ann");
  const run = queuedRun(r);
  const tick = r.queue.enqueue({
    id: nextId(r.ctx, "job"),
    kind: "tick",
    role: "writer",
    title: "A tick",
    prompt: "# Tick\n\nDo.",
    task: ["Do."],
    writes: [{ path: "company/reports/writer/<job>.md", shape: "A report" }],
    origin: "pipeline",
    runId: run.id,
    stage: "draft",
  });
  r.queue.lease(tick.id, "ann");
  for (const job of [taskJob, tick]) {
    for (const body of [{}, { note: "Done" }]) {
      const refused = await r.post(`/api/jobs/${job.id}/done`, body);
      assert.equal(refused.status, 400, `${job.kind} ${JSON.stringify(body)}`);
      assert.deepEqual(failure(refused), { ok: false, error: `${job.id} is ${job.kind}, not a to-do: give ok and a file, or ok false and the error` });
    }
    // Refused before anything was done: the job is as it was.
    const after = r.queue.get(job.id);
    assert.deepEqual([after?.status, after?.leasedBy, after?.attempts, after?.result], ["leased", "ann", 1, null]);
  }

  // An id nobody has.
  const unknown = await r.post("/api/jobs/j-99/done", {});
  assert.equal(unknown.status, 404);
  assert.deepEqual(failure(unknown), { ok: false, error: "no job j-99" });

  // A report without what it needs, and a field nobody reads.
  for (const [body, error] of [
    [{ ok: true }, "POST /api/jobs/{id}/done: file must be text (got undefined)"],
    [{ ok: false }, "POST /api/jobs/{id}/done: error must be text (got undefined)"],
    [{ ok: "yes", file: "company/reports/writer/x.md" }, 'POST /api/jobs/{id}/done: ok must be true or false (got "yes")'],
    [{ ok: null }, "POST /api/jobs/{id}/done: ok must be true or false (got null)"],
    [{ note: "Done", extra: 1 }, 'POST /api/jobs/{id}/done: unknown field "extra": the fields are ok, file, error, note, usage'],
    [{ ok: true, file: 4 }, "POST /api/jobs/{id}/done: file must be text (got 4)"],
  ] as const) {
    const refused = await r.post(`/api/jobs/${taskJob.id}/done`, body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.deepEqual(failure(refused), { ok: false, error }, JSON.stringify(body));
  }
  // A report that names a file the job does not: the queue's own refusal.
  const notNamed = await r.post(`/api/jobs/${taskJob.id}/done`, { ok: true, file: "company/reports/writer/other.md" });
  assert.equal(notNamed.status, 409);
  assert.match(failure(notNamed).error, new RegExp(`^${taskJob.id} is not accepted: "company/reports/writer/other.md" is not a file the job names`));
  // A to-do with a report's body is the queue's refusal too: it is ended with a note alone.
  const open = todo(r, "A to-do");
  const reported = await r.post(`/api/jobs/${open.id}/done`, { ok: true, file: "company/reports/writer/x.md" });
  assert.equal(reported.status, 409);
  assert.equal(failure(reported).error, `${open.id} is a to-do: it is ended with "${r.ctx.company.cli} job done ${open.id}"`);
  // And one that ended is not ended again.
  const noted = answer<{ job: Job }>(await r.post(`/api/jobs/${open.id}/done`, { note: "Seen" }));
  assert.equal(noted.job.status, "done");
  const twice = await r.post(`/api/jobs/${open.id}/done`, { note: "Again" });
  assert.equal(twice.status, 409);
  assert.equal(failure(twice).error, `${open.id} is done, not open`);

  assert.equal(r.queue.get(taskJob.id)?.status, "leased", "the task is still with ann");
  assert.equal(r.posts(), 1, "one POST was answered: the note on the to-do");
  assert.equal(r.wakes(), 1);
});

test("POST /api/jobs/{id}/wake asks the token; a company that gives no wake command refuses before anything is started; one that gives it answers what the wake says, and the state says the command is there (§6.12)", async (t) => {
  const plain = await rig(t);
  const job = task(plain, "Waiting for a worker");
  assert.equal((await plain.post(`/api/jobs/${job.id}/wake`, {}, null)).status, 403, "a change of the company asks the token like any other");
  const refused = await plain.post(`/api/jobs/${job.id}/wake`, {});
  assert.equal(refused.status, 409);
  assert.deepEqual(failure(refused), {
    ok: false,
    error: "the company gives no wake command: put commands.wake in company/config/company.json, a command line as transports.json writes one",
  });
  assert.equal(plain.posts(), 0);
  assert.equal(answer<StateDocument>(await plain.get("/api/state")).company.wake, false, "and the page knows not to offer the control");

  // With the command: the wake the composition root made runs, and what it says is the answer of the row.
  const asked: string[] = [];
  const waking = await rig(t, {
    world: { company: { commands: { wake: ["{node}", "company/wakers/wake.mjs", "{job}"] } } },
    http: {
      wakeWorker: async (id) => {
        asked.push(id);
        if (id === "j-nope") throw new Refusal(404, `no job ${id}`);
        return { pid: 4242 };
      },
    },
  });
  const missing = await waking.post("/api/jobs/j-nope/wake", {});
  assert.equal(missing.status, 404);
  assert.deepEqual([failure(missing), asked], [{ ok: false, error: "no job j-nope" }, ["j-nope"]]);
  // The body is read before the wake is made.
  const extra = await waking.post("/api/jobs/j-nope/wake", { now: true });
  assert.equal(extra.status, 400);
  assert.deepEqual(asked, ["j-nope"]);
  const waiting = task(waking, "Waiting too");
  const woken = await waking.post(`/api/jobs/${waiting.id}/wake`, {});
  assert.equal(woken.status, 200, woken.text);
  assert.deepEqual([answer(woken), waking.queue.get(waiting.id)?.status, asked], [{ ok: true, pid: 4242 }, "queued", ["j-nope", waiting.id]]);
  assert.equal(answer<StateDocument>(await waking.get("/api/state")).company.wake, true);

  // A program that is not there, started by the machine's own spawn through the real wake: a setting of the company that is wrong, answered as one is (400) and not as a failure of the server's. Nothing was started.
  let real: WakeWorker = () => Promise.reject(new Error("the wake was not made"));
  const absent = await rig(t, { world: { company: { commands: { wake: ["foreman-no-such-program", "{job}"] } } }, http: { wakeWorker: (id) => real(id) } });
  real = wakeWorkerOf(absent.ctx) ?? real;
  const nobody = task(absent, "Waiting for nobody");
  const notThere = await absent.post(`/api/jobs/${nobody.id}/wake`, {});
  assert.equal(notThere.status, 400, notThere.text);
  assert.deepEqual(failure(notThere), {
    ok: false,
    error:
      "company/config/company.json: commands.wake: the program could not be started: spawn foreman-no-such-program ENOENT. It is not there as the command names it, or it may not be run",
  });
  assert.equal(absent.queue.get(nobody.id)?.status, "queued");
});
