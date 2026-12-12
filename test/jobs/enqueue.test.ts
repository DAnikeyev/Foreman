// A job put in the queue (J1): what its row holds, what is refused before anything is written (§6.2.13),
// and what a job keeps for itself: the most attempts it was given, and the id it was made with.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, iso, query, recentEvents } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { EnqueueInput } from "../../src/jobs/index.ts";
import { QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { rig, rowOf, RUN } from "./helpers/queue.ts";

test("1. enqueue: the job is queued, availableAt is createdAt, attempts is 0, maxAttempts is 3, promptChars is the prompt's length, and the event is job.created", (t) => {
  const r = rig(t);
  const prompt = "# Task j-1: A first task\n\nWrite the report.\n";
  const job = r.task({
    title: "A first task",
    prompt,
    task: ["Write the report.", "Name the source."],
    writes: [
      { path: "company/reports/writer/first.md", shape: "A report" },
      { path: "company/runs/notes.json", shape: "The notes" },
    ],
  });
  assert.deepEqual(job, {
    id: "j-1",
    kind: "task",
    status: "queued",
    role: "writer",
    title: "A first task",
    prompt,
    promptChars: prompt.length,
    task: ["Write the report.", "Name the source."],
    // The paths only: what each holds is in the prompt.
    writes: ["company/reports/writer/first.md", "company/runs/notes.json"],
    origin: "operator",
    parentId: null,
    runId: null,
    stage: null,
    onceKey: null,
    createdAt: iso(r.t0),
    availableAt: iso(r.t0),
    leaseUntil: null,
    leasedBy: null,
    attempts: 0,
    maxAttempts: 3,
    doneAt: null,
    result: null,
    error: null,
    note: null,
    cancelRequested: false,
  });
  // What was given back is what the ledger keeps, column for column.
  assert.deepEqual(r.queue.get("j-1"), job);
  assert.deepEqual(rowOf(r.world, "jobs", "id = ?", ["j-1"]), {
    id: "j-1",
    kind: "task",
    status: "queued",
    role: "writer",
    title: "A first task",
    prompt,
    promptChars: prompt.length,
    task: '["Write the report.","Name the source."]',
    writes: '["company/reports/writer/first.md","company/runs/notes.json"]',
    origin: "operator",
    parentId: null,
    runId: null,
    stage: null,
    onceKey: null,
    createdAt: iso(r.t0),
    availableAt: iso(r.t0),
    leaseUntil: null,
    leasedBy: null,
    attempts: 0,
    maxAttempts: 3,
    doneAt: null,
    result: null,
    error: null,
    note: null,
    cancelRequested: 0,
  });
  const events = recentEvents(r.world.ctx.ledger);
  assert.deepEqual(
    events.map((one) => [one.kind, one.message, one.data, one.jobId, one.runId, one.at]),
    [["job.created", "j-1 queued: writer — A first task (operator)", { job: "j-1", role: "writer" }, "j-1", null, iso(r.t0)]],
  );
  assert.equal(r.queue.get("j-9"), undefined, "an id nobody knows is no job");

  // A tick is the same row with its run and its stage, and its event says the run.
  const tick = r.tick({ parentId: "j-1", onceKey: "one-tick" });
  assert.deepEqual([tick.kind, tick.runId, tick.stage, tick.origin, tick.parentId, tick.onceKey, tick.maxAttempts], ["tick", RUN, "draft", "pipeline", "j-1", "one-tick", 3]);
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 1).map((one) => [one.kind, one.message, one.data, one.runId]), [
    ["job.created", "j-2 queued: writer — Job 2 (pipeline)", { job: "j-2", role: "writer" }, RUN],
  ]);
});

test("2. enqueue refuses an empty prompt, no file to write, an empty title and a path that is not plain relative, each with its message", (t) => {
  const r = rig(t);
  const good = { title: "A task", prompt: "Do it.", writes: [{ path: "company/reports/writer/a.md", shape: "A report" }] };
  const cases: [overrides: Partial<EnqueueInput>, message: string][] = [
    [{ prompt: "" }, "a job needs a prompt"],
    [{ prompt: "  \n " }, "a job needs a prompt"],
    [{ writes: [] }, "a job needs at least one file to write"],
    [{ title: "" }, "a job needs a title"],
    [{ title: "  " }, "a job needs a title"],
    [{ writes: [{ path: "/etc/hosts", shape: "x" }] }, "/etc/hosts is not a path relative to the root"],
    [{ writes: [{ path: "company/reports/../config/roles.json", shape: "x" }] }, "company/reports/../config/roles.json is not a path relative to the root"],
    [{ writes: [{ path: "C:/reports/a.md", shape: "x" }] }, "C:/reports/a.md is not a path relative to the root"],
    [{ writes: [{ path: "company\\reports\\a.md", shape: "x" }] }, "company\\reports\\a.md is not a path relative to the root"],
    [{ writes: [{ path: "a//b.md", shape: "x" }] }, "a//b.md is not a path relative to the root"],
    [{ writes: [{ path: "", shape: "x" }] }, " is not a path relative to the root"],
    // A file that is right keeps nothing back: one wrong path among the files refuses the job.
    [{ writes: [...good.writes, { path: "../outside.md", shape: "x" }] }, "../outside.md is not a path relative to the root"],
  ];
  for (const [overrides, message] of cases) {
    refusal(() => r.task({ ...good, ...overrides }), 400, message);
  }
  // A refused call writes nothing.
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT id FROM jobs"), []);
  assert.deepEqual(recentEvents(r.world.ctx.ledger), []);
  assert.equal(r.task(good).status, "queued");
});

test("33. a prompt with an emoji counts it as two characters", (t) => {
  const r = rig(t);
  const prompt = "Write 😀 now";
  assert.equal(prompt.length, 12, "UTF-16 code units, what String.length counts");
  const job = r.task({ prompt });
  assert.equal(job.promptChars, 12);
  assert.equal(rowOf(r.world, "jobs", "id = ?", [job.id])?.promptChars, 12);
});

test("38. enqueue with a path that is the standing instructions of the company: refused (§6.2.13)", (t) => {
  const r = rig(t);
  const path = "company/config/instructions.md";
  refusal(() => r.task({ writes: [{ path, shape: "The instructions" }] }), 400, `${path} is the standing instructions: no job writes them`);
  refusal(() => r.task({ writes: [{ path: "company/reports/writer/a.md", shape: "A report" }, { path, shape: "The instructions" }] }), 400, `${path} is the standing instructions: no job writes them`);
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT id FROM jobs"), [], "nothing was written");

  // The path is the company's: a company that keeps them elsewhere refuses that path, and the usual one is a file like any other.
  const kept = "company/rules/instructions.md";
  const other = rig(t, { world: { company: { paths: { instructions: kept } } } });
  refusal(() => other.task({ writes: [{ path: kept, shape: "x" }] }), 400, `${kept} is the standing instructions: no job writes them`);
  assert.deepEqual(other.task({ writes: [{ path, shape: "x" }] }).writes, [path]);
});

test("a title is trimmed and cut to 200 characters, and a prompt and task lines are kept whole", (t) => {
  const r = rig(t);
  const job = r.task({ title: `  ${"t".repeat(250)}  `, prompt: `  ${"p".repeat(160_000)}  `, task: ["  Keep  ", "the lines  ", ""] });
  assert.equal(job.title, "t".repeat(200));
  assert.equal(job.prompt, `  ${"p".repeat(160_000)}  `, "nothing of a prompt is ever cut");
  assert.equal(job.promptChars, 160_004);
  assert.deepEqual(job.task, ["  Keep  ", "the lines  ", ""], "the lines are the role's to bound, and are kept as they were given");
});

test("the most attempts is copied from the settings when a job is queued, and a change of the setting later leaves the job as it is", (t) => {
  const r = rig(t);
  const first = r.task();
  assert.equal(first.maxAttempts, 3);
  changeSettings(r.world.ctx, [QUEUE_SETTINGS], "queue", { attempts: 5 });
  assert.equal(r.task().maxAttempts, 5, "the next job is given what is in force");
  assert.equal(r.queue.get(first.id)?.maxAttempts, 3, "the first keeps what it was given");
  assert.deepEqual(r.queue.limits(), { attempts: 5, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60], batchMax: 4 }, "limits() gives what is in force");
});

test("a job with a onceKey is made once for ever (§6.2.11): while a job with the key is there, whatever it became, enqueue gives that job back and writes nothing", async (t) => {
  const r = rig(t);
  const first = r.task({ onceKey: "one" });
  const again = r.task({ onceKey: "one", title: "The same, asked again", prompt: "Another text." });
  assert.deepEqual([again.id, again.title, again.prompt], [first.id, first.title, first.prompt], "the job that is there is given back as it is");
  assert.equal(r.messages().length, 1, "and nothing was written to the log");

  // Whatever it became: done is not a reason to make it again.
  r.queue.lease(first.id, "ann");
  r.write(first);
  await r.queue.complete(first.id, r.report(first));
  const lines = r.messages().length;
  assert.equal(r.task({ onceKey: "one" }).status, "done");
  assert.equal(r.messages().length, lines, "nothing was written");

  // From another queue on the ledger, as another process asks: the same job, and still one row.
  const other = createQueue(r.world.reopen());
  const input: EnqueueInput = { id: "j-99", kind: "task", role: "writer", title: "Asked again", prompt: "Again.", task: [], writes: [{ path: "company/reports/writer/again.md", shape: "A report" }], origin: "operator", onceKey: "one" };
  assert.equal(other.enqueue(input).id, first.id);
  assert.equal(query(r.world.ctx.ledger, "SELECT COUNT(*) AS n FROM jobs")[0]?.n, 1, "one row");

  // Another key makes another job, which is made once too; and a job without a key is made every time.
  const second = r.task({ onceKey: "two" });
  assert.equal(r.task({ onceKey: "two" }).id, second.id);
  r.queue.cancel(second.id);
  assert.equal(r.task({ onceKey: "two" }).status, "cancelled", "cancelled is not a reason either: the key is spent for ever");
  assert.notEqual(r.task().id, r.task().id);
  assert.equal(r.queue.list().length, 4);
});
