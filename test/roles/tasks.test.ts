// A role's task (§6.10) and a role's schedule (§6.4.7): a task goes into the one queue with its whole
// prompt, in one transaction with the checks a delegation asks for. The grant is the operator's, in
// roles.json alone; a manager queues for the roles it was granted, and only while it holds the task
// it was doing. A schedule queues one task of the default, and never two.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { nextId } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { createTask, previousReport, roleTimers } from "../../src/roles/index.ts";
import type { TaskInput } from "../../src/roles/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, dayOf, rig, rolesFile } from "./helpers/rig.ts";

const FILE = "company/config/roles.json";

test("3. createTask of a role that is not in the file: the refusal of Roles.get, before anything is written", (t) => {
  const r = rig(t);
  refusal(() => r.task("nobody"), 404, 'no role "nobody": the roles are researcher, editor, writer');
  refusal(() => createTask(r.world.ctx, r.queue, { role: "nobody", origin: "report" }), 404, 'no role "nobody": the roles are researcher, editor, writer');
  assert.deepEqual(r.queue.list(), []);
  assert.deepEqual(r.messages(), []);
  assert.equal(r.task().id, "j-1", "no id was spent");
});

test("11. memory: a first task has no previous report; after a done task whose report is there the next names it; the report deleted, it is not named; a failed task is not memory", async (t) => {
  const r = rig(t);
  const memory = (): string | null => previousReport(r.world.ctx, "researcher");
  const names = (report: string): string => `- Your previous report, what you said last time: ${report}. Read it first: this task may continue it.`;
  const first = r.task();
  assert.equal(memory(), null);
  assert.equal(first.prompt?.includes("Your previous report, what you said last time"), false);

  // With a worker, and then failed, a task is no memory: only what was done is.
  await r.hold(first);
  assert.equal(memory(), null);
  r.queue.fail(first.id, "not today");
  assert.equal(memory(), null);
  assert.equal(r.task().prompt?.includes("Your previous report, what you said last time"), false);

  const done = await r.finished();
  assert.equal(memory(), done.writes[0]);
  assert.ok(r.task().prompt?.includes(names(done.writes[0])));

  // The report deleted, it is not named; put back, it is.
  rmSync(r.file(done.writes[0]));
  assert.equal(memory(), null);
  assert.equal(r.task().prompt?.includes("Your previous report, what you said last time"), false);
  r.world.write(done.writes[0], "# Report\n");
  assert.equal(memory(), done.writes[0]);

  // The newest task that is done is the memory.
  const second = await r.finished("researcher", "# A later report\n");
  assert.equal(memory(), second.writes[0]);
  assert.ok(r.task().prompt?.includes(names(second.writes[0])));

  // A tick's output is no memory, and a report of another role is not this role's.
  const tick = r.queue.enqueue({
    id: nextId(r.world.ctx, "job"),
    kind: "tick",
    role: "researcher",
    title: "Judge the draft",
    prompt: "# Tick j-9: Judge the draft\n\nWrite the verdict.\n",
    task: ["Judge the draft."],
    writes: [{ path: "company/reports/verdict.md", shape: "The verdict" }],
    origin: "pipeline",
  });
  r.world.write("company/reports/verdict.md", "# Verdict\n");
  await r.queue.lease(tick.id, "ann");
  await r.queue.complete(tick.id, tick.writes[0]);
  assert.equal(memory(), second.writes[0]);
  assert.equal(previousReport(r.world.ctx, "writer"), null);
  assert.equal(previousReport(r.world.ctx, "nobody"), null);

  // A task cancelled after it was done leaves what it wrote as it was: a cancelled task is not memory, and it takes none away.
  const cancelled = r.task();
  r.queue.cancel(cancelled.id);
  assert.equal(memory(), second.writes[0]);
});

test("23. delegation: a manager may queue a task for a role it manages; the prompt of the task names the parent", async (t) => {
  const r = rig(t);
  const manager = await r.hold(r.task("editor", { task: "Judge the draft." }));
  const delegate = (input: Partial<TaskInput> = {}): Job => createTask(r.world.ctx, r.queue, { role: "writer", task: "Rewrite the second section.", parent: manager.id, as: "ann", origin: "operator", ...input });
  const task = delegate({ title: "Rewrite" });
  assert.deepEqual([task.kind, task.role, task.status, task.parentId, task.origin, task.title, task.task], ["task", "writer", "queued", manager.id, "operator", "Rewrite", ["Rewrite the second section."]]);
  assert.ok(task.prompt?.endsWith("If the work cannot be finished: foreman tick done j-2 --fail \"the reason, in one line\".\n"), "the prompt is a task's own, with its id");
  assert.equal(r.messages().at(-1), `${task.id} queued: writer — Rewrite (operator)`);
  // A delegation is made while the manager holds its task: the grant does not make the child a memory of anything.
  assert.equal(previousReport(r.world.ctx, "editor"), null);

  // The grant is read from the file as it is when the task is queued: taken back, the same call is refused, and nothing is written.
  const file = rolesFile();
  (file.roles[1] as Record<string, unknown>).manages = [];
  r.world.write(FILE, JSON.stringify(file));
  refusal(() => delegate(), 403, `${manager.id} is editor's, and the editor role does not manage writer: it manages no role. Ask the operator`);
  assert.equal(r.queue.list({ kind: "task", role: "writer" }).length, 1);
});

test("24. delegation refused: a role it does not manage, a parent the worker does not hold, a parent that is not leased, a parent with cancelRequested, parent without as", async (t) => {
  const r = rig(t);
  const delegate = (parent: string, as: string | undefined = "ann"): Job => createTask(r.world.ctx, r.queue, { role: "writer", task: "Rewrite.", parent, as, origin: "operator" });
  const held = "a task is delegated from a task you hold";

  // A role it does not manage: 403, with what it manages.
  const researcher = await r.hold(r.task());
  refusal(() => delegate(researcher.id), 403, `${researcher.id} is researcher's, and the researcher role does not manage writer: it manages no role. Ask the operator`);
  const editor = await r.hold(r.task("editor", { task: "Judge the draft." }));
  refusal(
    () => createTask(r.world.ctx, r.queue, { role: "researcher", task: "Read again.", parent: editor.id, as: "ann", origin: "operator" }),
    403,
    `${editor.id} is editor's, and the editor role does not manage researcher: it manages writer. Ask the operator`,
  );

  // A parent the worker does not hold: 409.
  const other = await r.hold(r.task("editor", { task: "Judge it." }), undefined, "bob");
  refusal(() => delegate(other.id), 409, `${other.id} is leased by bob, not by ann`);

  // A parent that is not leased: 409, whatever else it is.
  const waiting = r.task("editor", { task: "Judge this." });
  refusal(() => delegate(waiting.id), 409, `${waiting.id} is queued: ${held}`);
  r.queue.park(waiting.id);
  refusal(() => delegate(waiting.id), 409, `${waiting.id} is parked: ${held}`);
  const ended = r.task("editor", { task: "Judge that." });
  r.queue.cancel(ended.id);
  refusal(() => delegate(ended.id), 409, `${ended.id} is cancelled: ${held}`);
  const failed = await r.hold(r.task("editor", { task: "Judge." }));
  r.queue.fail(failed.id, "cannot judge");
  // The backoff after the second failed attempt is five minutes (§6.2.6): the clock moves past it.
  for (let attempt = 2; attempt <= 3; attempt += 1) {
    r.world.clock.advance(6 * MINUTE);
    r.queue.lease(failed.id, "ann");
    r.queue.fail(failed.id, "cannot judge");
  }
  assert.equal(r.queue.get(failed.id)?.status, "failed");
  refusal(() => delegate(failed.id), 409, `${failed.id} is failed: ${held}`);
  const finished = await r.hold(r.task("editor", { task: "Judge none." }));
  // The editor writes two files, and both must be there before its report is accepted (§6.2.8).
  r.world.write(`company/notes/${finished.id}.txt`, "Notes.\n");
  await r.queue.complete(finished.id, r.report(finished));
  refusal(() => delegate(finished.id), 409, `${finished.id} is done: ${held}`);

  // A parent whose cancellation the operator asked for is no longer held, and neither is one whose lease ran out.
  const cancelling = await r.hold(r.task("editor", { task: "Judge on." }));
  r.queue.cancel(cancelling.id);
  assert.equal(r.queue.get(cancelling.id)?.cancelRequested, true, "it is still with the worker until it reports");
  refusal(() => delegate(cancelling.id), 409, `${cancelling.id} is leased: ${held}`);
  const stale = await r.hold(r.task("editor", { task: "Judge late." }));
  r.world.clock.advance(31 * MINUTE);
  refusal(() => delegate(stale.id), 409, `${stale.id} is leased: ${held}`);

  // parent without as: 400.
  const carls = await r.hold(r.task("editor", { task: "Judge for carl." }), undefined, "carl");
  refusal(() => createTask(r.world.ctx, r.queue, { role: "writer", task: "Rewrite.", origin: "operator", parent: carls.id }), 400, `${carls.id} needs --as: the worker that holds it`);
  refusal(() => delegate(carls.id, "  "), 400, `${carls.id} needs --as: the worker that holds it`);

  // A parent that is no job, or no task.
  refusal(() => delegate("j-99"), 404, "no job j-99");
  const todo = r.queue.openTodo({ title: "A to-do", origin: "operator" });
  refusal(() => delegate(todo.id), 409, `${todo.id} is a todo, not a task: a task is delegated from a task`);
  const tick = r.queue.enqueue({
    id: nextId(r.world.ctx, "job"),
    kind: "tick",
    role: "researcher",
    title: "Judge the draft",
    prompt: "# Tick: Judge the draft\n",
    task: ["Judge the draft."],
    writes: [{ path: "company/reports/verdict.md", shape: "The verdict" }],
    origin: "pipeline",
  });
  refusal(() => delegate(tick.id), 409, `${tick.id} is a tick, not a task: a task is delegated from a task`);

  // Nothing was written by any of them: no task of the writer, no to-do of a report, no id spent.
  assert.deepEqual(r.queue.list({ kind: "task", role: "writer" }), []);
  assert.equal(r.messages().filter((message) => message.includes("writer")).length, 0);
});

test("25. without parent nothing is checked: the operator queues a task for any role, whatever is held", async (t) => {
  const r = rig(t);
  await r.hold(r.task("editor", { task: "Judge the draft." }), undefined, "bob");
  // Nobody holds anything for ann, and no role was granted to anybody who asks here: the operator is the caller.
  const task = r.task("writer", { task: "Rewrite.", as: "ann" });
  assert.deepEqual([task.kind, task.status, task.parentId, task.origin], ["task", "queued", null, "operator"]);
  assert.equal(task.prompt?.includes("delegated by"), false);
  // A blank parent is no parent.
  assert.equal(r.task("writer", { task: "Again.", parent: "  " }).parentId, null);
});

test("26. the role timer: a role with a default task gets a task of origin timer; a role with a task queued, leased or parked is skipped; a role without a default task is skipped", (t) => {
  const r = rig(t);
  const definitions = r.registerTimers();
  assert.deepEqual(definitions.map((one) => [one.id, one.title, one.spec]), [
    ["role:researcher", "Researcher: schedule", { kind: "daily", time: "09:00" }],
    ["role:editor", "Editor: schedule", { kind: "interval", everyMinutes: 60 }],
    ["role:writer", "Writer: schedule", { kind: "weekly", time: "10:30", weekday: 1 }],
  ]);
  // Like every timer, a role's starts off: it runs by itself only when the operator turns it on (§6.4.7).
  assert.deepEqual(
    r.timers.list().map((row) => [row.id, row.enabled, row.nextRunAt]),
    [
      ["role:editor", false, null],
      ["role:researcher", false, null],
      ["role:writer", false, null],
    ],
  );

  // Run by hand: a task of the default lines, of origin timer.
  assert.deepEqual(r.timers.runNow("role:researcher").result, { note: "task j-1 queued" });
  const first = r.queue.get("j-1") as Job;
  assert.deepEqual([first.kind, first.role, first.origin, first.status, first.title, first.task], ["task", "researcher", "timer", "queued", `Researcher — ${dayOf(r.t0)}`, ["Read what your previous report left open and write today's report."]]);
  assert.equal(r.messages().at(-1), "role:researcher fired: task j-1 queued (by the operator)");

  // Queued, the task makes the next moment skip: never two tasks of one default.
  const waits = { skipped: "a task of the researcher role waits already or is with a worker" };
  assert.deepEqual(r.timers.runNow("role:researcher").result, waits);
  assert.equal(r.messages().at(-1), "role:researcher fired: nothing done: a task of the researcher role waits already or is with a worker (by the operator)");
  // With a worker too.
  r.queue.lease(first.id, "ann");
  assert.deepEqual(r.timers.runNow("role:researcher").result, waits);
  assert.equal(r.queue.list({ kind: "task", role: "researcher" }).length, 1);

  // Failed for good, it no longer waits: a new task is queued.
  r.queue.fail(first.id, "not today");
  for (let attempt = 2; attempt <= 3; attempt += 1) {
    r.world.clock.advance(6 * MINUTE);
    r.queue.lease(first.id, "ann");
    r.queue.fail(first.id, "not today");
  }
  assert.equal(r.queue.get(first.id)?.status, "failed");
  assert.deepEqual(r.timers.runNow("role:researcher").result, { note: "task j-2 queued" });
  // Parked, it waits again.
  r.queue.park("j-2");
  assert.deepEqual(r.timers.runNow("role:researcher").result, waits);

  // A role without a default task: nothing is queued, and the moment says why.
  assert.deepEqual(r.timers.runNow("role:editor").result, { skipped: "the editor role has no default task" });
  assert.equal(r.messages().at(-1), "role:editor fired: nothing done: the editor role has no default task (by the operator)");
  assert.deepEqual(r.queue.list({ kind: "task", role: "editor" }), []);

  // By its schedule: the moment that comes queues one task, and comes no more that day.
  r.timers.set("role:writer", { enabled: true });
  const due = r.timers.get("role:writer")?.nextRunAt;
  assert.ok(due);
  r.world.clock.set(Date.parse(due));
  assert.deepEqual(r.timers.check().map((one) => [one.id, one.result]), [["role:writer", { note: "task j-3 queued" }]]);
  assert.equal(r.messages().at(-1), "role:writer fired: task j-3 queued");
  assert.deepEqual(r.timers.check(), []);

  // The task is the default task as the file has it when the moment comes, and a role that is gone is an error on its timer, for the operator to see.
  const file = rolesFile();
  (file.roles[0] as Record<string, unknown>).defaultTask = ["Read the new sources and write the report."];
  file.roles.splice(1);
  r.world.write(FILE, JSON.stringify(file));
  r.queue.cancel("j-2");
  assert.deepEqual(r.timers.runNow("role:researcher").result, { note: "task j-4 queued" });
  assert.deepEqual(r.queue.get("j-4")?.task, ["Read the new sources and write the report."]);
  refusal(() => r.timers.runNow("role:writer"), 409, 'timer role:writer failed: no role "writer": the roles are researcher');
  assert.equal(r.timers.get("role:writer")?.lastError, 'no role "writer": the roles are researcher');
  assert.equal(r.queue.list({ kind: "task", role: "writer" }).length, 1, "nothing was queued by the moment that failed");
});

test("roleTimers makes a definition a role at a time, from the file as it is when they are made", (t) => {
  const r = rig(t, { world: { roles: undefined } });
  assert.deepEqual(roleTimers(r.world.ctx, r.roles, r.queue), []);
  const file = rolesFile();
  file.roles.push({ ...file.roles[2], id: "clerk", name: "Clerk", purpose: "Files.", scheduleDefault: { kind: "one-shot", at: "2026-06-01T09:00:00" } });
  r.world.write(FILE, JSON.stringify(file));
  const definitions = roleTimers(r.world.ctx, r.roles, r.queue);
  assert.equal(definitions.length, 4);
  assert.deepEqual(definitions.map((one) => one.id), ["role:researcher", "role:editor", "role:writer", "role:clerk"]);
  // The definition registers as any timer does, with the role's spec, off. A one-shot without a zone is the local time of the machine (§6.4.1).
  r.timers.register(definitions[3]);
  const clerk = r.timers.get("role:clerk");
  assert.deepEqual([clerk?.spec, clerk?.enabled, clerk?.title], [{ kind: "one-shot", at: new Date(2026, 5, 1, 9, 0, 0, 0).toISOString() }, false, "Clerk: schedule"]);
});
