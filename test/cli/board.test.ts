// The board (§6.2.9 to §6.2.11, §6.10, §6.19): what the operator does with a job, a task and a to-do
// from a terminal. Each command calls the function the page calls for the same row, so every refusal is
// the queue's own, with the numbers to right it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job, JobView } from "../../src/jobs/index.ts";
import type { RoleView } from "../../src/roles/index.ts";
import { jobOf, rig } from "./helpers/rig.ts";
import type { Line } from "./helpers/rig.ts";

const REPORT = "# Report\n\nThe work is done.\n";

/** The ids of the jobs of a `job list` line. */
function ids(line: Line): string[] {
  return (line.jobs as JobView[]).map((one) => one.id);
}

test("9. job list, job show, job cancel, job park, job retry, job done: each with its line and its refusal (§6.2.9 to §6.2.11, §6.2.13)", async (t) => {
  const r = rig(t);
  const [first, second, third] = [r.task(), r.task("editor", "Edit the draft."), r.task()];
  const todo = r.todo();
  const later = r.todo({ title: "Read the report" });

  // The list is the board's own, in its order; a list shows no prompt, and `job show` gives the job whole.
  const list = await r.run("job", "list");
  assert.deepEqual(list.line, { ok: true, jobs: r.queue.list() });
  assert.deepEqual(ids(list.line), [first.id, second.id, third.id, todo.id, later.id]);
  assert.deepEqual(ids((await r.run("job", "list", "--role", "editor")).line), [second.id]);
  assert.deepEqual(ids((await r.run("job", "list", "--kind", "todo")).line), [todo.id, later.id]);
  assert.deepEqual(ids((await r.run("job", "list", "--status", "queued", "--kind", "task")).line), [first.id, second.id, third.id]);
  assert.deepEqual(ids((await r.run("job", "list", "--status", "parked")).line), []);
  assert.deepEqual(ids((await r.run("job", "list", "--limit", "2")).line), [first.id, second.id]);
  const show = await r.run("job", "show", first.id);
  assert.deepEqual(show.line, { ok: true, job: r.queue.get(first.id) });
  assert.match((show.line.job as Job).prompt ?? "", /## The task/);
  assert.equal((await r.run("job", "show", "j-nope")).line.error, "no job j-nope");
  assert.equal((await r.run("job", "show")).line.error, "{id} is needed: job show {id}");

  // Cancel: at once for what waits; a to-do too. What ended is left as it is.
  assert.equal(jobOf((await r.run("job", "cancel", first.id)).line).status, "cancelled");
  assert.equal(jobOf((await r.run("job", "cancel", todo.id)).line).status, "cancelled");
  const ended = await r.run("job", "cancel", first.id);
  assert.equal(ended.line.error, `${first.id} is cancelled: only a queued, leased, parked, failed or open job can be cancelled`);

  // Park and retry: the operator's hold on a task.
  const park = await r.run("job", "park", third.id);
  assert.equal(jobOf(park.line).status, "parked");
  assert.equal(jobOf(park.line).availableAt, null);
  assert.equal((await r.run("job", "park", third.id)).line.error, `${third.id} is parked: only a queued or failed job can be parked`);
  assert.equal((await r.run("job", "park", todo.id)).line.error, `${todo.id} is cancelled: only a queued or failed job can be parked`);
  // Nothing leases a parked task, and retry makes it ready at once.
  assert.deepEqual((await r.run("tick", "next", "--as", "ann", "--role", "writer")).line, { ok: true, none: true });
  const retry = await r.run("job", "retry", third.id);
  assert.equal(jobOf(retry.line).status, "queued");
  assert.deepEqual(jobOf(retry.line), r.queue.get(third.id));
  assert.equal((await r.run("job", "retry", first.id)).line.error, `${first.id} is cancelled: only a queued, parked or failed task can be retried`);
  const done = await r.run("job", "done", later.id, "--note", "It needed nobody.");
  assert.equal(jobOf(done.line).status, "done");
  assert.equal(jobOf(done.line).note, "It needed nobody.");
  assert.deepEqual(jobOf(done.line), r.queue.get(later.id));
  // A to-do is ended by `job done` alone; for a job in any other status its status is said.
  assert.equal((await r.run("job", "done", later.id)).line.error, `${later.id} is done, not open`);
  assert.equal((await r.run("job", "done", third.id)).line.error, `${third.id} is queued, not open`);
  assert.equal(r.queue.get(third.id)?.status, "queued");

  // A tick is its run's to hold, and is never retried by itself.
  const tick = r.tick();
  assert.equal((await r.run("job", "park", tick.id)).line.error, `${tick.id} is a tick of run r-1: cancel or retry the run`);
  assert.equal((await r.run("job", "retry", tick.id)).line.error, `${tick.id} is a tick of run r-1, which is running: a tick is never retried by itself`);
  assert.equal(jobOf((await r.run("job", "cancel", tick.id)).line).status, "cancelled");
});

test("9b. a leased job: park waits for its report, cancel asks the worker to stop, and the report ends it as cancelled (§6.2.9, J7)", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  const parked = await r.run("job", "park", task.id);
  assert.equal(parked.line.error, `${task.id} is with ann: wait for its report, or cancel it`);
  const asked = await r.run("job", "cancel", task.id);
  const job = jobOf(asked.line);
  assert.equal(job.status, "leased", "the operator cannot stop a worker's session");
  assert.equal(job.cancelRequested, true);
  // The worker reports, and the report ends the job as cancelled: what it wrote is not accepted.
  r.write(task.writes[0], REPORT);
  const report = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(report.code, 1);
  assert.equal(report.line.error, `${task.id} was cancelled by the operator while it ran`);
  assert.equal(r.queue.get(task.id)?.status, "cancelled");
});

test("10. task add queues a task for a role: with a title, as a delegation with --parent and --as, and refused for a role the delegating one does not manage (§6.10)", async (t) => {
  const r = rig(t);
  const added = await r.run("task", "add", "writer", "Write the second chapter.", "--title", "Chapter two");
  const job = jobOf(added.line);
  assert.equal(added.code, 0);
  assert.deepEqual(
    [job.kind, job.role, job.title, job.status, job.origin, job.parentId, job.task],
    ["task", "writer", "Chapter two", "queued", "operator", null, ["Write the second chapter."]],
  );
  assert.match(job.prompt ?? "", /Write the second chapter\./);
  assert.deepEqual(job, r.queue.get(job.id));

  // No title: the first line of the text names the task. No text: the default task of the role stands in.
  assert.equal(jobOf((await r.run("task", "add", "editor", "Edit the draft.\nKeep the voice.")).line).title, "Edit the draft.");
  const byDefault = jobOf((await r.run("task", "add", "reviewer")).line);
  assert.deepEqual(byDefault.task, ["Do the default task of the reviewer."]);
  assert.equal((await r.run("task", "add", "nobody", "Do it.")).line.error, 'no role "nobody": the roles are writer, editor, reviewer');
  assert.equal((await r.run("task", "add")).line.error, "{role} is needed: task add {role} {text} --title {t} --parent {id} --as {name}");

  // A delegation: the worker that holds a task of the editor queues one for a role the editor was granted.
  const held = r.task("editor", "Edit the whole draft.");
  await r.run("tick", "next", "--as", "ann", "--role", "editor");
  const delegated = await r.run("task", "add", "writer", "Write chapter two.", "--parent", held.id, "--as", "ann", "--title", "Chapter two, delegated");
  const child = jobOf(delegated.line);
  assert.equal(child.parentId, held.id);
  assert.equal(child.origin, "operator", "a task queued by `task add` is the operator's, a delegation included (§6.2.2)");
  assert.match(child.prompt ?? "", new RegExp(`This task was delegated by editor in job ${held.id}\\.`));

  // Refused: the editor manages the writer and nobody else. Nothing is queued for a refused delegation.
  const before = r.queue.list().length;
  const refused = await r.run("task", "add", "reviewer", "Judge it.", "--parent", held.id, "--as", "ann");
  assert.equal(refused.code, 1);
  assert.equal(refused.line.error, `${held.id} is editor's, and the editor role does not manage reviewer: it manages writer. Ask the operator`);
  assert.equal(r.queue.list().length, before);
  // The three checks: the parent is a task, the worker holds it, and it says who it is.
  assert.equal((await r.run("task", "add", "writer", "x", "--parent", held.id)).line.error, `${held.id} needs --as: the worker that holds it`);
  assert.equal((await r.run("task", "add", "writer", "x", "--parent", held.id, "--as", "ben")).line.error, `${held.id} is leased by ann, not by ben`);
  const loose = r.task("writer", "A loose task.");
  assert.equal((await r.run("task", "add", "writer", "x", "--parent", loose.id, "--as", "ann")).line.error, `${loose.id} is queued: a task is delegated from a task you hold`);
  const todo = r.todo();
  assert.equal((await r.run("task", "add", "writer", "x", "--parent", todo.id, "--as", "ann")).line.error, `${todo.id} is a todo, not a task: a task is delegated from a task`);
  assert.equal((await r.run("task", "add", "writer", "x", "--parent", "j-nope", "--as", "ann")).line.error, "no job j-nope");
});

test("11. todo add opens a to-do for the operator; role list and role show give the roles as the page does (§6.2.2, §6.19)", async (t) => {
  const r = rig(t);
  const opened = await r.run("todo", "add", "Choose the colour of the page", "--note", "The report of the writer asks for it.");
  const todo = jobOf(opened.line);
  assert.deepEqual([todo.kind, todo.status, todo.origin, todo.note, todo.task, todo.leasedBy, todo.prompt], ["todo", "open", "operator", "The report of the writer asks for it.", ["Choose the colour of the page"], null, null]);
  assert.deepEqual(todo, r.queue.get(todo.id));
  // A to-do is never leased.
  assert.deepEqual((await r.run("tick", "next", "--as", "ann")).line, { ok: true, none: true });
  assert.deepEqual(jobOf((await r.run("todo", "add", "Sign the report")).line).task, ["Sign the report"]);

  const listed = await r.run("role", "list");
  const roles = listed.line.roles as RoleView[];
  assert.deepEqual(
    roles.map((one) => [one.id, one.name, one.charter, one.manages, one.managedBy, one.queued, one.lastTask]),
    [
      ["writer", "Writer", "company/roles/writer/charter.md", [], ["editor"], 0, null],
      ["editor", "Editor", "company/roles/editor/charter.md", ["writer"], [], 0, null],
      ["reviewer", "Reviewer", "company/roles/reviewer/charter.md", [], [], 0, null],
    ],
  );
  // Each role's schedule is its timer, registered here as a server registers it at its start: off, with the spec of the file (§6.4.7).
  assert.deepEqual(
    roles.map((one) => [one.schedule?.id, one.schedule?.spec, one.schedule?.enabled]),
    [
      ["role:writer", { kind: "daily", time: "09:00" }, false],
      ["role:editor", { kind: "daily", time: "09:00" }, false],
      ["role:reviewer", { kind: "daily", time: "09:00" }, false],
    ],
  );

  // What waits for a role counts what is queued and what a worker holds; the newest task is the last given.
  const first = r.task("editor", "Edit the draft.");
  const second = r.task("editor", "Edit it again.");
  assert.equal(jobOf((await r.run("tick", "next", "--as", "ann", "--role", "editor")).line).id, first.id);
  const after = (await r.run("role", "list")).line.roles as RoleView[];
  assert.deepEqual(
    after.map((one) => one.queued),
    [0, 2, 0],
    "the editor's task that a worker holds and the one that is queued both wait",
  );
  const { prompt: _prompt, task: _task, ...view } = r.queue.get(second.id) as Job;
  assert.deepEqual(after[1].lastTask, view);
  assert.equal(after[0].lastTask, null);

  const shown = await r.run("role", "show", "editor");
  assert.deepEqual(shown.line, { ok: true, role: after[1] });
  const nobody = await r.run("role", "show", "nobody");
  assert.equal(nobody.code, 1);
  assert.equal(nobody.line.error, 'no role "nobody": the roles are writer, editor, reviewer');
});
