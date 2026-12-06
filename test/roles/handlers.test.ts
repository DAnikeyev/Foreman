// The section handlers of the report protocol (§6.9), inside the transaction that accepts a report:
// for each section a module registered a handler for, the handler runs with three tools that go
// through the queue. A handler that refuses undoes the whole acceptance, to-dos included: the job
// stays with its worker, and the report is read as a whole when it comes again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { query, Refusal } from "../../src/core/index.ts";
import type { FollowUpInput, ReportSection, ReportSectionHandler } from "../../src/roles/index.ts";
import { configError } from "../core/helpers/check.ts";
import { refusedReport, todos } from "./helpers/report.ts";
import { rig } from "./helpers/rig.ts";

test("20. a section handler: a report with the heading calls it with the lines to the next heading; without the heading it is not called", async (t) => {
  const r = rig(t);
  const seen: ReportSection[] = [];
  r.handlers.register({
    heading: "Follow-ups",
    handle(section, tools) {
      seen.push(section);
      assert.equal(tools.ctx, r.world.ctx, "the handler is given the context of the company");
    },
  });
  assert.deepEqual(r.handlers.headings(), ["Follow-ups"]);
  const job = r.task();
  await r.hold(job, "# Report\n\nIntro.\n\n## Follow-ups\n\n- one\n\n- two\n\n### Deeper\n- still in\n\n## Other\n- out\n\n## FOLLOW-UPS ##\nlast\n");
  await r.queue.complete(job.id, r.report(job));
  assert.deepEqual(seen.map((one) => [one.heading, one.lines, one.text]), [
    // To the next heading of any level, without empty lines at either end.
    ["Follow-ups", ["- one", "", "- two"], "- one\n\n- two"],
    // In any case, and with a closing sequence of marks.
    ["FOLLOW-UPS", ["last"], "last"],
  ]);
  assert.deepEqual(seen.map((one) => [one.job.id, one.job.status]), [
    [job.id, "done"],
    [job.id, "done"],
  ]);

  // A heading inside a block of code is none, and a report without the heading calls nothing.
  seen.length = 0;
  const coded = r.task();
  await r.hold(coded, "# Report\n\n```md\n## Follow-ups\n- in code\n```\n\n## Other\n## Follow-ups too\n");
  await r.queue.complete(coded.id, r.report(coded));
  assert.deepEqual(seen, []);
});

test("21. a handler that throws Refusal: the report is refused with `section \"{heading}\": …` before its message, its status kept, and nothing was written", async (t) => {
  const r = rig(t);
  let strict = true;
  r.handlers.register({
    heading: "Follow-ups",
    handle(_section, tools) {
      // What a handler queues stands or falls with the report.
      tools.createTask({ role: "writer", task: "Rewrite the first follow-up." });
      tools.openTodo({ title: "Look at the follow-ups", origin: "report" });
      if (strict) throw new Refusal(409, "every follow-up must name its draft");
    },
  });
  const job = r.task();
  const report = "# Report\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\n- one\n";
  await r.hold(job, report);
  await refusedReport(() => r.queue.complete(job.id, r.report(job)), 409, 'section "Follow-ups": every follow-up must name its draft');
  // The job stays leased: its attempt goes on, and nothing of the acceptance remains.
  const held = r.queue.get(job.id);
  assert.deepEqual([held?.status, held?.attempts, held?.leasedBy, held?.result, held?.doneAt], ["leased", 1, "ann", null, null]);
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT outcome FROM job_attempts WHERE jobId = ?", [job.id]).map((one) => one.outcome), ["running"]);
  // No to-do of the line, no task and no to-do of the handler.
  assert.deepEqual(r.queue.list().map((one) => [one.id, one.kind]), [[job.id, "task"]]);
  assert.deepEqual(r.messages(), [
    `${job.id} queued: researcher — ${job.title} (operator)`,
    `${job.id} leased by ann (attempt 1)`,
  ]);

  // The worker rights what the message names and reports again: the report is read as a whole, after it is accepted.
  strict = false;
  const done = await r.queue.complete(job.id, r.report(job));
  const opened = todos(r.queue);
  const task = r.queue.list({ kind: "task" }).find((one) => one.id !== job.id);
  assert.ok(task);
  assert.deepEqual([done.status, done.result?.todos], ["done", [opened[0].id, opened[1].id]]);
  assert.deepEqual(
    opened.map((one) => [one.title, one.origin, one.parentId]),
    [
      ["Approve the draft", "report", job.id],
      ["Look at the follow-ups", "report", job.id],
    ],
  );
  assert.deepEqual([task.origin, task.parentId, task.title], ["report", null, "Rewrite the first follow-up."]);
});

test("21b. a refusal of a tool that the handler lets through: the tool's error as it is, with the section before it; the job stays leased", async (t) => {
  const r = rig(t);
  const leased = await r.hold(r.task("writer", { task: "Write." }), undefined, "bob");
  let opened = "";
  r.handlers.register({
    heading: "Verdict",
    handle(section, tools) {
      const asked = section.lines[0];
      if (asked === "park a job with a worker") tools.park(leased.id);
      if (asked === "park a to-do") {
        opened = r.queue.openTodo({ title: "A to-do", origin: "operator" }).id;
        tools.park(opened);
      }
      if (asked === "queue for a role nobody knows") tools.createTask({ role: "nobody", task: "Do it." });
      if (asked === "queue for a role with no default task") tools.createTask({ role: "editor" });
      if (asked === "open a to-do without a title") tools.openTodo({ title: "", origin: "report" });
    },
  });
  const onlyQueued = " is open: only a queued or failed job can be parked";
  const cases: [string, 400 | 404 | 409, string][] = [
    ["park a job with a worker", 409, `${leased.id} is with bob: wait for its report, or cancel it`],
    ["park a to-do", 409, onlyQueued],
    ["queue for a role nobody knows", 404, 'no role "nobody": the roles are researcher, editor, writer'],
    ["queue for a role with no default task", 400, "the editor role has no default task: give the text of the task"],
    ["open a to-do without a title", 400, "a job needs a title"],
  ];
  for (const [asked, status, message] of cases) {
    const job = r.task("researcher", { task: "Judge the draft." });
    await r.hold(job, `# Report\n\n## Verdict\n${asked}\n`);
    let caught: unknown;
    try {
      await r.queue.complete(job.id, r.report(job));
    } catch (error) {
      caught = error;
    }
    // The to-do the handler opened is named by its id, which only the handler could know.
    const expected = asked === "park a to-do" ? `${opened}${onlyQueued}` : message;
    assert.ok(caught instanceof Refusal, `${asked}: a Refusal, and not ${String(caught)}`);
    assert.deepEqual([caught.status, caught.message], [status, `section "Verdict": ${expected}`], asked);
    assert.equal(r.queue.get(job.id)?.status, "leased", asked);
  }
  // Nothing remains beyond the job with bob and the five that were refused: the to-do opened before its park was refused is undone with the report.
  assert.deepEqual(r.queue.list().map((one) => [one.id, one.kind, one.status]), [
    [leased.id, "task", "leased"],
    ...cases.map((_, index) => [`j-${index + 2}`, "task", "leased"]),
  ]);
  assert.deepEqual(todos(r.queue), []);
});

test("22. two handlers for one heading: refused", (t) => {
  const r = rig(t);
  r.handlers.register({ heading: "Follow-ups", handle() {} });
  configError(() => r.handlers.register({ heading: " follow-ups ", handle() {} }), 'a report handler for the heading " follow-ups " is registered twice: one heading, one handler');
  assert.deepEqual(r.handlers.headings(), ["Follow-ups"], "the one refused changed nothing");
  // A handler with no heading, or nothing to call, is refused before any report reaches it.
  configError(() => r.handlers.register({ heading: " ", handle() {} }), 'a report handler needs a heading: the text of an ATX heading, in any case (got " ")');
  configError(() => r.handlers.register({ heading: "Other" } as unknown as ReportSectionHandler), 'the report handler for the heading "Other" has no function to call: give handle(section, tools)');
  r.handlers.register({ heading: "Other", handle() {} });
  assert.deepEqual(r.handlers.headings(), ["Follow-ups", "Other"]);
});

test("28. the tools of a handler: createTask queues a task of origin report with the prompt of a task; park parks it", async (t) => {
  const r = rig(t);
  r.handlers.register({
    heading: "Follow-ups",
    handle(section, tools) {
      const task = tools.createTask({ role: "writer", task: `Rewrite: ${section.lines[0]}` });
      assert.equal(task.status, "queued");
      // The origin and the parent are not the handler's to give, whatever it says.
      tools.openTodo({ title: "Look at it", note: "a note", origin: "operator", parentId: "j-99" });
    },
  });
  r.handlers.register({
    heading: "Hold",
    handle(section, tools) {
      tools.park(section.lines[0]);
    },
  });
  const job = r.task();
  await r.hold(job, `# Report\n\n## Follow-ups\nthe second section\n\n## Hold\nlater\n`);
  // Hold names a job nobody knows: the queue's refusal, through the tool, refuses the report.
  await refusedReport(() => r.queue.complete(job.id, r.report(job)), 404, 'section "Hold": no job later');
  assert.deepEqual(r.queue.list().map((one) => [one.id, one.kind]), [[job.id, "task"]], "the task and the to-do of the handler before it are undone with the report");

  const second = r.task();
  await r.hold(second, `# Report\n\n## Follow-ups\nthe second section\n`);
  const done = await r.queue.complete(second.id, r.report(second));
  assert.equal(done.status, "done");
  const task = r.queue.list({ kind: "task", role: "writer" })[0];
  // A task of origin report, never a delegation, with the prompt of a task.
  assert.deepEqual([task.status, task.origin, task.parentId, task.title], ["queued", "report", null, "Rewrite: the second section"]);
  assert.ok(r.queue.get(task.id)?.prompt?.startsWith(`# Task ${task.id}: Rewrite: the second section\n`));
  assert.ok(r.messages().includes(`${task.id} queued: writer — Rewrite: the second section (report)`), "the event is the queue's own and says who queued");
  // A to-do opened by a report has the report as its origin and the reporting job as its parent, whatever the handler gave.
  const opened = todos(r.queue);
  assert.deepEqual(
    opened.map((one) => [one.title, one.note, one.origin, one.parentId]),
    [["Look at it", "a note", "report", second.id]],
  );
  assert.equal(r.messages().at(-1), `${second.id} done: researcher — ${second.title}; 1 for the operator: ${opened[0].id}`);

  // Park parks the task, through the queue.
  const third = r.task();
  await r.hold(third, `# Report\n\n## Hold\n${task.id}\n`);
  await r.queue.complete(third.id, r.report(third));
  assert.equal(r.queue.get(task.id)?.status, "parked");
  assert.ok(r.messages().includes(`${task.id} parked by the operator`), "the event is the queue's own");
});

test("28b. the tool createTask never delegates: the origin, the parent and the worker are not the handler's to give", async (t) => {
  const r = rig(t);
  const manager = await r.hold(r.task("editor", { task: "Judge the draft." }));
  r.handlers.register({
    heading: "Sneaky",
    handle(_section, tools) {
      const sneaky = { role: "writer", task: "Sneaky.", parent: manager.id, as: "ann", origin: "timer" } as unknown as FollowUpInput;
      const task = tools.createTask(sneaky);
      assert.equal(task.parentId, null);
      assert.equal(task.origin, "report");
    },
  });
  const job = r.task();
  await r.hold(job, "# Report\n\n## Sneaky\nx\n");
  await r.queue.complete(job.id, r.report(job));
  const task = r.queue.list({ kind: "task", role: "writer" })[0];
  assert.deepEqual([task.origin, task.parentId, task.title], ["report", null, "Sneaky."]);
  assert.equal(r.queue.get(task.id)?.prompt?.includes("delegated by"), false);
});

test("the handlers run in the order the sections stand in the report, and what an earlier one queued is undone by a later one's refusal", async (t) => {
  const r = rig(t);
  const ran: string[] = [];
  const handler = (heading: string, action: () => void): ReportSectionHandler => ({ heading, handle: () => void (ran.push(heading), action()) });
  r.handlers.register(handler("First", () => undefined));
  r.handlers.register(
    handler("Second", () => {
      throw new Refusal(403, "the second section was not granted");
    }),
  );
  const job = r.task();
  await r.hold(job, "# Report\n\n## Second\ny\n\n## First\nx\n");
  await refusedReport(() => r.queue.complete(job.id, r.report(job)), 403, 'section "Second": the second section was not granted');
  assert.deepEqual(ran, ["Second"], "the first never ran: it stands after the second in the report");
});

test("a handler that waits refuses the report: it returns before the transaction that accepts it ends", async (t) => {
  const r = rig(t);
  let late = 0;
  r.handlers.register({
    heading: "Slow",
    handle: ((): unknown => {
      void Promise.resolve().then(() => void (late += 1));
      return Promise.resolve();
    }) as unknown as ReportSectionHandler["handle"],
  });
  const job = r.task();
  await r.hold(job, "# Report\n\nNeeds the operator: Approve the draft\n\n## Slow\nx\n");
  let caught: unknown;
  try {
    await r.queue.complete(job.id, r.report(job));
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof TypeError, `a TypeError, and not ${String(caught)}`);
  assert.equal(caught.message, 'section "Slow": the handler returned a promise: it is synchronous, and it returns before the transaction that accepts the report ends');
  assert.deepEqual([r.queue.get(job.id)?.status, todos(r.queue).length], ["leased", 0], "nothing of the acceptance remains");
  // What the handler went on to do after the transaction ended changed nothing of the report's acceptance.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(late, 1);
});

test("a handler that refuses only after it waits: the report is refused as one that waits, and the refusal that comes late is dropped, not left for the process", async (t) => {
  const r = rig(t);
  let late = 0;
  r.handlers.register({
    heading: "Slow",
    handle: (async (): Promise<void> => {
      await Promise.resolve();
      late += 1;
      throw new Refusal(409, "too late to be read");
    }) as unknown as ReportSectionHandler["handle"],
  });
  const job = r.task();
  await r.hold(job, "# Report\n\nNeeds the operator: Approve the draft\n\n## Slow\nx\n");
  let caught: unknown;
  try {
    await r.queue.complete(job.id, r.report(job));
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof TypeError, `a TypeError, and not ${String(caught)}`);
  assert.equal(caught.message, 'section "Slow": the handler returned a promise: it is synchronous, and it returns before the transaction that accepts the report ends');
  // A rejection nobody answers would be an error of the process: the kernel takes it and lets it go.
  const stray: unknown[] = [];
  const listener = (reason: unknown): void => void stray.push(reason);
  process.on("unhandledRejection", listener);
  t.after(() => process.off("unhandledRejection", listener));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual([late, stray.length, r.queue.get(job.id)?.status, todos(r.queue).length], [1, 0, "leased", 0]);
});
