// The report protocol (§6.7), inside the transaction that accepts a report: every line that begins
// with "Needs the operator:" opens one to-do for the operator. A task's report is read always, and a
// tick's only when it is markdown. The section handlers are the other half of the protocol (§6.9):
// their tests are in handlers.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso, nextId } from "../../src/core/index.ts";
import { createQueue, createValidatorRegistry } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { createTask, reportProtocol } from "../../src/roles/index.ts";
import { refusedReport, todos } from "./helpers/report.ts";
import { rig } from "./helpers/rig.ts";

test("17. the report protocol: a line `Needs the operator: X` opens one to-do with its title, its parent, its origin and its note", async (t) => {
  const r = rig(t);
  const job = r.task();
  const asking = [
    "Needs the operator: Approve the draft",
    "- **Needs the operator:** Publish the page",
    "1. NEEDS THE OPERATOR: answer the mail",
    "* __Needs the operator: __sign the form__",
    "Nothing here is urgent.",
  ];
  await r.hold(job, ["# Report of the day", "", ...asking].join("\n"));
  const done = await r.queue.complete(job.id, r.report(job));
  assert.equal(done.status, "done");
  const opened = todos(r.queue);
  const note = `asked for by the researcher job ${job.id}: ${job.title}`;
  assert.deepEqual(
    opened.map((one) => [one.kind, one.title, one.status, one.origin, one.role, one.parentId, one.note, one.availableAt, one.leasedBy, one.prompt]),
    [
      ["todo", "Approve the draft", "open", "report", null, job.id, note, null, null, null],
      ["todo", "Publish the page", "open", "report", null, job.id, note, null, null, null],
      ["todo", "answer the mail", "open", "report", null, job.id, note, null, null, null],
      ["todo", "sign the form", "open", "report", null, job.id, note, null, null, null],
    ],
  );
  // The whole line is what the operator is asked.
  assert.deepEqual(
    opened.map((one) => one.task),
    asking.slice(0, 4).map((line) => [line]),
  );
  // The ids of the to-dos are in the result of the job and in its event.
  const ids = opened.map((one) => one.id).join(", ");
  assert.deepEqual(done.result?.todos, opened.map((one) => one.id));
  assert.equal(r.messages().at(-1), `${job.id} done: researcher — ${job.title}; 4 for the operator: ${ids}`);
  // A to-do is for the operator: no worker is handed it.
  assert.equal(r.queue.leaseNext({ worker: "ann" }), null);
});

test("18. a line with nothing after the colon opens nothing; no such line, no to-do", async (t) => {
  const r = rig(t);
  const job = r.task();
  await r.hold(
    job,
    [
      "# Report",
      "",
      "Needs the operator:",
      "- **Needs the operator:**",
      "Needs the operator:   ",
      "__Needs the operator:__",
      "Needs the operator to answer.",
      "## Needs the operator: a heading asks for nothing",
      "I need the operator: nor does this.",
      "",
    ].join("\n"),
  );
  const report = r.report(job);
  const done = await r.queue.complete(job.id, report);
  assert.deepEqual(done.result, { file: report, bytes: Buffer.byteLength(r.world.read(report)), todos: [] });
  assert.equal(done.status, "done");
  assert.deepEqual(todos(r.queue), []);
  assert.equal(r.messages().at(-1), `${job.id} done: researcher — ${job.title}`, "the event says nothing of to-dos");

  const other = r.task();
  await r.hold(other, "# Report\n\nAll is well.\n");
  assert.deepEqual((await r.queue.complete(other.id, r.report(other))).result?.todos, []);
  assert.deepEqual(todos(r.queue), []);
});

test("19. the same title twice in one report opens one to-do", async (t) => {
  const r = rig(t);
  const job = r.task();
  await r.hold(
    job,
    [
      "Needs the operator: Approve the draft",
      "- **Needs the operator: Approve the draft**",
      "needs the operator:   Approve the draft  ",
      // Another case is another title.
      "Needs the operator: approve the draft",
      // A long title is cut to 200 characters.
      `Needs the operator: ${"l".repeat(250)}`,
      "",
    ].join("\n"),
  );
  await r.queue.complete(job.id, r.report(job));
  const opened = todos(r.queue);
  assert.deepEqual(
    opened.map((one) => [one.title.length, one.title.slice(0, 30)]),
    [
      [17, "Approve the draft"],
      [17, "approve the draft"],
      [200, "l".repeat(30)],
    ],
  );
  // The to-do keeps the first line that asked for its title.
  assert.deepEqual(opened[0].task, ["Needs the operator: Approve the draft"]);
});

test("a line inside a fenced block of code asks for nothing; the same line after the fence asks", async (t) => {
  const r = rig(t);
  let followed = 0;
  r.handlers.register({ heading: "Follow-ups", handle: () => void (followed += 1) });
  // A report that quotes what an older report asked for, in a block of code: the report is read once, and the
  // block is no heading either (§6.9).
  const job = r.task();
  await r.hold(
    job,
    [
      "# Report",
      "",
      "Needs the operator: Approve the draft",
      "",
      "What the report before this one asked for:",
      "",
      "```md",
      "- **Needs the operator:** Publish the page",
      "## Follow-ups",
      "- one",
      "```",
      "",
      "~~~text",
      "Needs the operator: sign the form",
      "```",
      "Needs the operator: answer the mail",
      "~~~",
      "",
      "Needs the operator: **Publish the page**",
      "Needs the operator: sign the form",
      "",
      "## Follow-ups",
      "- two",
      "",
    ].join("\n"),
  );
  const done = await r.queue.complete(job.id, r.report(job));
  assert.deepEqual([done.status, followed], ["done", 1], "the one section is the one outside the block");
  assert.deepEqual(
    todos(r.queue).map((one) => one.title),
    ["Approve the draft", "Publish the page", "sign the form"],
    "nothing inside either block, and the back ticks inside the block of tildes do not close it",
  );

  // A fence that never closes holds every line after it.
  const unclosed = r.task();
  await r.hold(unclosed, "# Report\n\n```\nNeeds the operator: Approve the draft\n");
  const second = await r.queue.complete(unclosed.id, r.report(unclosed));
  assert.deepEqual([second.status, second.result?.todos], ["done", []]);
});

test("the bold marks of a title: those that enclose it are no part of it, and those inside stay", async (t) => {
  const r = rig(t);
  const job = r.task();
  await r.hold(
    job,
    [
      "Needs the operator: **Approve the draft**",
      // A word in bold at each end: the marks are the text's own, and the title is kept whole and balanced.
      "Needs the operator: **approve** the draft, then **publish**",
      // A pair of underscores may be a name's own.
      "Needs the operator: look at what __init__.py does",
      // The label's closing mark first, then a title written whole in bold.
      "**Needs the operator:** **Publish now**",
      // The colon outside the bold: the form a model writes the most.
      "- **Needs the operator**: Publish the page",
      // Only marks: no title.
      "Needs the operator: __",
      "",
    ].join("\n"),
  );
  await r.queue.complete(job.id, r.report(job));
  assert.deepEqual(
    todos(r.queue).map((one) => one.title),
    ["Approve the draft", "**approve** the draft, then **publish**", "look at what __init__.py does", "Publish now", "Publish the page"],
  );
});

test("the protocol runs for a task always, and for a tick only when its report is markdown", async (t) => {
  const r = rig(t);
  // A tick is the pipeline's to queue: one row of a run is written here for its foreign key, as the tests of the queue do.
  execute(r.world.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt) VALUES ('r-1', 'brief', 'running', 'operator', ?)", [iso(r.t0)]);
  const tick = (path: string): Job =>
    r.queue.enqueue({
      id: nextId(r.world.ctx, "job"),
      kind: "tick",
      role: "researcher",
      title: "Judge the draft",
      prompt: "# Tick\n\nWrite the verdict.\n",
      task: ["Judge the draft."],
      writes: [{ path, shape: "The verdict" }],
      origin: "pipeline",
      runId: "r-1",
      stage: "verdict",
    });
  const verdict = tick("company/runs/r-1/verdict.json");
  await r.hold(verdict, '{"verdict": "needs the operator: Approve the draft"}\n');
  const first = await r.queue.complete(verdict.id, r.report(verdict));
  assert.deepEqual([first.status, first.result?.todos, todos(r.queue).length], ["done", [], 0], "a file that is not markdown is not read for lines");

  // Markdown in any case of its ending is markdown.
  const notes = tick("company/runs/r-1/notes.MD");
  await r.hold(notes, "# Notes\n\nNeeds the operator: Approve the draft\n");
  const second = await r.queue.complete(notes.id, r.report(notes));
  const opened = todos(r.queue);
  assert.deepEqual([second.result?.todos.length, opened[0].title, opened[0].parentId, opened[0].note], [1, "Approve the draft", notes.id, `asked for by the researcher job ${notes.id}: Judge the draft`]);
});

test("a validator of the role runs before the protocol: a report it refuses is never read for the operator", async (t) => {
  const validators = createValidatorRegistry();
  let looked = 0;
  validators.set("researcher", (input) => {
    looked += 1;
    return input.files[0].text.includes("## Findings") ? [] : [`${input.files[0].path}: it has no "## Findings" heading`];
  });
  const r = rig(t, { queue: { validators } });
  let followed = 0;
  r.handlers.register({ heading: "Follow-ups", handle: () => void (followed += 1) });
  const job = r.task();
  const report = r.report(job);
  await r.hold(job, "# Report\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\n- one\n");
  // The validator's problem is the queue's refusal, naming the file and what to fix (§6.8).
  await refusedReport(() => r.queue.complete(job.id, report), 409, `${job.id} is not accepted: ${report}: it has no "## Findings" heading`);
  assert.deepEqual([looked, followed, todos(r.queue).length, r.queue.get(job.id)?.status], [1, 0, 0, "leased"]);
  // The worker fixes what the message names: the validator accepts, and the protocol runs.
  r.world.write(report, "# Report\n\n## Findings\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\n- one\n");
  const done = await r.queue.complete(job.id, report);
  assert.deepEqual([done.status, done.result?.todos.length, looked, followed, todos(r.queue)[0].parentId], ["done", 1, 2, 1, job.id]);
});

test("the first line of a report is read the same behind a byte order mark", async (t) => {
  const r = rig(t);
  let followed = 0;
  r.handlers.register({ heading: "Follow-ups", handle: () => void (followed += 1) });
  // A mark is how a file was written, not a part of its first line: neither an ask nor a heading is hidden behind it.
  const job = r.task();
  await r.hold(job, "\uFEFFNeeds the operator: Approve the draft\n");
  const done = await r.queue.complete(job.id, r.report(job));
  assert.deepEqual([done.result?.todos.length, todos(r.queue)[0].title, todos(r.queue)[0].task], [1, "Approve the draft", ["Needs the operator: Approve the draft"]]);
  const heading = r.task();
  await r.hold(heading, "\uFEFF## Follow-ups\n- one\n");
  await r.queue.complete(heading.id, r.report(heading));
  assert.equal(followed, 1, "the section is found behind the mark");
});

test("a report is read by the handlers of the registry it was given: a registry that is not this kernel's own offers none, and nothing is called", async (t) => {
  const r = rig(t);
  const queue = createQueue(r.world.ctx, { acceptSteps: [reportProtocol({ register: () => undefined, headings: () => ["Follow-ups"] }, r.queue)] });
  const job = createTask(r.world.ctx, queue, { role: "researcher", origin: "operator", task: "Judge." });
  r.world.write(job.writes[0], "# Report\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\n- one\n");
  await queue.lease(job.id, "ann");
  const done = await queue.complete(job.id, job.writes[0]);
  assert.deepEqual([done.status, done.result?.todos.length], ["done", 1], "the lines are read as ever, and no handler can be called");
  assert.deepEqual(todos(queue).map((one) => one.title), ["Approve the draft"]);
});
