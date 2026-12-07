// What the module of the example does with a report once code has accepted it (docs/ARCHITECTURE.md,
// section 7.14, tests 4 and 9): the lines under `## Follow-ups` become tasks, and a line that begins
// `Needs the operator:` becomes a to-do. Both are written inside the transaction that accepts the
// report, on the clock of the test, in the process of the test. No model is called.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal, createWorkerSteps, iso, startRun } from "../../src/index.ts";
import type { App, Job, StateDocument } from "../../src/index.ts";
import { failure, rejection } from "../core/helpers/check.ts";
import { cardOf, columnOf, counted, titlesOf } from "./helpers/page.ts";
import { jobOfStage, kinds, ofTheRun, story, waitTick } from "./helpers/pass.ts";
import { body, rig } from "./helpers/rig.ts";
import { offer, takenTask } from "./helpers/work.ts";

/** The name of the worker that reports. */
const ANN = "ann";
/** The most a line of a task is cut to for a title: the last of its characters says that it was cut (section 7.5). */
const TITLE_CHARS = 80;
/** The most characters the text of a task may hold (section 6.6.7). */
const TASK_CHARS = 6000;

/** The day of a moment as a file name of the example writes it: from the calendar of the machine's zone, read through the clock of the test. */
function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** How many tasks of the roles are parked, and how many to-dos are open. */
const waiting = (app: App): [number, number] => [app.queue.list({ kind: "task", status: "parked" }).length, app.queue.list({ kind: "todo", status: "open" }).length];

test("4. the report handler: lines under ## Follow-ups in the researcher's report become parked tasks of the researcher", async (t) => {
  const r = rig(t);
  const app = await r.open({ lookMs: 20 });
  const long = "Write the two findings side by side, and say which of them the brief should quote first, and why.";

  // A report with three follow-ups: with a marker, with a numbered marker, and without one. A line under the next heading is not one.
  const one = takenTask(
    r,
    app,
    "researcher",
    ["# A report", "", "## Findings", "", "- One finding, from company/notes/a.md.", "", "## Follow-ups", "", "- Read company/notes/b.md again.", "2) Ask for the file behind the second finding.", long, "", "## Sources", "", "- company/notes/a.md", ""].join("\n"),
    ANN,
  );
  const done = await offer(app, one.job, one.file);
  assert.deepEqual([done.status, done.result?.todos], ["done", []], "follow-ups are tasks and not to-dos: the result opens none");

  const parked = app.queue.list({ kind: "task", status: "parked" });
  assert.deepEqual(
    parked.map((job) => [job.title, job.origin, job.parentId, job.role, job.availableAt, job.attempts, job.runId]),
    [
      ["Read company/notes/b.md again.", "report", null, "researcher", null, 0, null],
      ["Ask for the file behind the second finding.", "report", null, "researcher", null, 0, null],
      [`${long.slice(0, TITLE_CHARS - 1)}…`, "report", null, "researcher", null, 0, null],
    ],
    "each line, without its marker, is a task of the role that wrote the report: of origin report, nobody's delegation, parked, and titled by its first line cut at 80",
  );
  assert.deepEqual(
    parked.map((job) => story(app.ctx, job.id)),
    parked.map((job) => [
      ["job.created", `${job.id} queued: researcher — ${job.title} (report)`],
      ["job.parked", `${job.id} parked by the operator`],
    ]),
    "each was queued and parked in the transaction of the report",
  );

  // Each is a task as `task add` makes one: whole, with its line and a prompt that says what to do and what to write.
  for (const view of parked) {
    const task = app.queue.get(view.id) as Job;
    assert.equal(task.task.length, 1);
    assert.ok((task.prompt as string).includes(`## The task\n${task.task[0]}\n`), "its line is the task");
    assert.ok(
      (task.prompt as string).includes(`## The exact files to write. No others.\n- company/reports/researcher/${localDay(r.clock.now())}-${task.id}.md: `),
      "it writes the report of the role, under its own id",
    );
  }

  // A parked task is never leased: nothing is handed to a worker while only parked tasks wait.
  assert.equal(app.queue.leaseNext({ worker: "bob" }), null);

  // The operator makes one ready: it is queued from now, and a worker does it as any task of the role.
  const ready = app.queue.retry(parked[0]?.id as string);
  assert.deepEqual([ready.status, ready.attempts, ready.availableAt], ["queued", 0, iso(r.clock.now())]);
  const took = app.queue.lease(ready.id, "bob");
  r.write(took.writes[0], "# A report\n\n## Findings\n\n- b.md says the same as yesterday.\n");
  assert.equal((await offer(app, took, took.writes[0])).status, "done");
  assert.deepEqual(
    app.queue.list({ kind: "task" }).map((job) => [job.id, job.status]),
    [
      [parked[1]?.id, "parked"],
      [parked[2]?.id, "parked"],
      [ready.id, "done"],
      [one.job.id, "done"],
    ],
    "what still waits comes first, then the two that ended, the newest first (section 6.19)",
  );

  // A report without the section makes no task.
  const plain = takenTask(r, app, "researcher", "# A report\n\n## Findings\n\n- One finding.\n", ANN);
  assert.equal((await offer(app, plain.job, plain.file)).status, "done");
  assert.deepEqual(waiting(app), [2, 0]);

  // A follow-up too long for the text of a task refuses the whole report, with the numbers of the cap. This report asks for the operator too, and its first follow-up would have been a task: nothing of it remains, and the job stays with its worker.
  const tooLong = takenTask(
    r,
    app,
    "researcher",
    `# A report\n\n## Findings\n\n- One finding.\n\nNeeds the operator: Read this report yourself.\n\n## Follow-ups\n\n- A follow-up that fits.\n- ${"x".repeat(TASK_CHARS + 1)}\n`,
    ANN,
  );
  const error = await rejection(
    () => offer(app, tooLong.job, tooLong.file),
    "refused",
    `section "Follow-ups": the task text is ${TASK_CHARS + 1} characters in 1 lines; the most is ${TASK_CHARS} characters in 80 lines: split it into tasks`,
  );
  assert.ok(error instanceof Refusal, `a Refusal, and not ${String(error)}`);
  assert.equal(error.status, 400, "the refusal of a handler keeps its own status, with the heading of its section put before its message (section 6.9)");
  assert.deepEqual([/[\r\n]/.test(error.message), error.message.includes("x".repeat(20))], [false, false], "and it says the numbers, not the text");
  const held = app.queue.get(tooLong.job.id) as Job;
  assert.deepEqual([held.status, held.leasedBy, held.attempts, held.result, held.doneAt], ["leased", ANN, 1, null, null], "the job stays with its worker: the acceptance was undone whole");
  assert.deepEqual(waiting(app), [2, 0], "neither the task of the first follow-up nor the to-do of the report is there");

  // The worker cuts the line and reports again: accepted, and the task and the to-do are there.
  r.write(
    tooLong.file,
    `# A report\n\n## Findings\n\n- One finding.\n\nNeeds the operator: Read this report yourself.\n\n## Follow-ups\n\n- A follow-up that fits.\n- ${"y".repeat(TASK_CHARS)}\n`,
  );
  const mended = await offer(app, tooLong.job, tooLong.file);
  assert.deepEqual([mended.status, mended.result?.todos.length], ["done", 1]);
  assert.deepEqual(waiting(app), [4, 1]);
  const cut = app.queue.list({ kind: "task", status: "parked" }).find((job) => job.title.startsWith("yyy"));
  assert.deepEqual([cut?.title.length, cut?.title.endsWith("…"), cut === undefined || "task" in cut], [TITLE_CHARS, true, false], "a list shows a task without its lines: the whole task is read with `get`");
  assert.equal((app.queue.get(cut?.id as string) as Job).task[0]?.length, TASK_CHARS, "and the line it was made of is whole");

  // The same of a tick: a draft of a run that has follow-ups makes tasks of the researcher, and the run goes on to its next stage. The engine follows runs from the moment the server of the app runs.
  const served = await r.serve({ app });
  const run = startRun(app.ctx, { pipeline: "brief", origin: "operator" });
  const draftTick = await waitTick(app.ctx, run.id, "draft");
  const draft = app.queue.lease(draftTick, ANN);
  r.write(draft.writes[0], `# A draft\n\n## Findings\n\n- One finding.\n\n## Follow-ups\n\n- Read company/notes/c.md before the brief is released.\n`);
  assert.equal((await offer(app, draft, draft.writes[0])).status, "done");
  const ofTheDraft = app.queue.list({ kind: "task", status: "parked" }).find((job) => job.title === "Read company/notes/c.md before the brief is released.");
  assert.deepEqual([ofTheDraft?.origin, ofTheDraft?.parentId, ofTheDraft?.role, ofTheDraft?.runId], ["report", null, "researcher", null], "a follow-up is the role's own task: of no run and of no job");
  assert.deepEqual(waiting(app), [5, 1]);
  await waitTick(app.ctx, run.id, "review");
  assert.equal(jobOfStage(app.ctx, run.id, "release"), null);
  await served.handle.stop();
});

test("9. a report with `Needs the operator: ...` puts a to-do in For you: the state document shows it, and the operator ends it", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const served = await r.serve({ app });
  const choose = "Choose the three sources for the brief";
  const quote = "Say whether the draft may quote a page";

  // The line is read as a model may write it: plain, bold, with a list marker, in any case. The same title twice opens one to-do; nothing after the colon opens none.
  const one = takenTask(
    r,
    app,
    "researcher",
    [
      "# A report",
      "",
      "## Findings",
      "",
      "- One finding.",
      "",
      `Needs the operator: ${choose}`,
      `- **Needs the operator:** ${choose}`,
      `needs the operator: ${quote}`,
      "Needs the operator:",
      "Needs the operator:   ",
      "",
    ].join("\n"),
    ANN,
  );
  const done = await offer(app, one.job, one.file);
  assert.equal(done.status, "done");
  const todos = (done.result?.todos ?? []).map((id) => app.queue.get(id) as Job);
  assert.deepEqual(
    todos.map((todo) => [todo.kind, todo.status, todo.origin, todo.parentId, todo.title, todo.task, todo.note, todo.attempts, todo.availableAt, todo.onceKey, todo.writes]),
    [
      ["todo", "open", "report", one.job.id, choose, [`Needs the operator: ${choose}`], `asked for by the researcher job ${one.job.id}: ${one.job.title}`, 0, null, null, []],
      ["todo", "open", "report", one.job.id, quote, [`needs the operator: ${quote}`], `asked for by the researcher job ${one.job.id}: ${one.job.title}`, 0, null, null, []],
    ],
    "each title once: the text after the colon. The whole line is what the operator is asked, and the report's job is where it came from",
  );
  // The to-dos were opened inside the transaction that ended the report: in the log they stand before its `job.done`, which says how many it opened and which.
  assert.deepEqual(kinds(app.ctx, ofTheRun).slice(-4), ["job.leased", "job.opened", "job.opened", "job.done"]);
  assert.deepEqual(
    story(app.ctx, one.job.id),
    [
      ["job.created", `${one.job.id} queued: researcher — ${one.job.title} (operator)`],
      ["job.leased", `${one.job.id} leased by ${ANN} (attempt 1)`],
      ["job.done", `${one.job.id} done: researcher — ${one.job.title}; 2 for the operator: ${todos.map((todo) => todo.id).join(", ")}`],
    ],
  );
  assert.deepEqual(
    todos.map((todo) => story(app.ctx, todo.id)),
    todos.map((todo) => [["job.opened", `${todo.id} opened for the operator: ${todo.title} (report)`]]),
  );

  // The state document shows them in For you: two open to-dos on the board, each with what is asked of it, and health counts them.
  const state = body<StateDocument>(await served.get("/api/state"));
  assert.deepEqual(state.jobs.filter((job) => job.status === "open").map((job) => [job.id, job.title]), [
    [todos[0]?.id, choose],
    [todos[1]?.id, quote],
  ]);
  const board = cardOf(state, "board");
  assert.deepEqual([counted(columnOf(board, "For you")), counted(columnOf(board, "Queued")), counted(columnOf(board, "Done"))], [2, 0, 1]);
  assert.deepEqual(titlesOf(columnOf(board, "For you")), [choose, quote]);
  for (const todo of todos) {
    const column = columnOf(board, "For you");
    assert.ok(column.includes(`<div class="small">Note: asked for by the researcher job ${one.job.id}: `), "the board says where it came from");
    assert.ok(column.includes(`data-post="/api/jobs/${todo.id}/done"`), "and offers to end it");
  }
  assert.deepEqual(titlesOf(columnOf(board, "Done")), [one.job.title]);
  const findings = state.health.findings.map((finding) => [finding.code, finding.severity, finding.message, finding.fix]);
  assert.deepEqual(findings, [["todo.open", "info", `2 to-do(s) wait for you; the oldest since ${iso(r.clock.now())}.`, "Open the page, or: foreman job list --kind todo"]]);

  // A worker is never handed one, by any road.
  assert.equal(app.queue.leaseNext({ worker: "bob" }), null);
  assert.deepEqual(createWorkerSteps(app.ctx, app.queue).step({ as: "bob" }), { ok: true, stop: true, reason: "queue-empty" });

  // The operator ends one with a note and cancels the other. For you is empty, Done holds all three, and health has nothing to say.
  const finished = app.queue.finishTodo(todos[0]?.id as string, "the three were chosen");
  const cancelled = app.queue.cancel(todos[1]?.id as string);
  assert.deepEqual([finished.status, finished.note, cancelled.status], ["done", "the three were chosen", "cancelled"]);
  assert.deepEqual(story(app.ctx, finished.id).slice(-1), [["job.done", `${finished.id} done: ${choose}`]]);
  assert.deepEqual(story(app.ctx, cancelled.id).slice(-1), [["job.cancelled", `${cancelled.id} cancelled by the operator`]]);
  failure(() => app.queue.finishTodo(finished.id), "refused", `${finished.id} is done, not open`);
  const after = body<StateDocument>(await served.get("/api/state"));
  const boardAfter = cardOf(after, "board");
  assert.deepEqual([counted(columnOf(boardAfter, "For you")), counted(columnOf(boardAfter, "Done"))], [0, 3]);
  assert.deepEqual(titlesOf(columnOf(boardAfter, "Done")).sort(), [quote, choose, one.job.title].sort());
  assert.deepEqual(after.health.findings, []);

  // The same line in the next report opens a to-do again: a line is read once in a report, and is nobody's key (unlike the to-do of a gate).
  const two = takenTask(r, app, "researcher", `# A report\n\n## Findings\n\n- One finding.\n\nNeeds the operator: ${choose}\n`, ANN);
  const again = await offer(app, two.job, two.file);
  assert.deepEqual([again.status, again.result?.todos.length], ["done", 1]);
  assert.equal(app.queue.get(again.result?.todos[0] as string)?.title, choose);
  assert.equal(app.queue.list({ kind: "todo", status: "open" }).length, 1);
});
