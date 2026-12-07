// What a restart changes nothing of (design rule 8). Roles keep no state of their own: the roles are
// read from the file at every use, a prompt is stored whole with its job, memory is the report of the
// last task done, and a grant is a column of the queue. So another process finds everything where it
// was, and what was in the middle goes on from there.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { Refusal } from "../../src/core/index.ts";
import type { Ctx } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { AcceptStep, Queue } from "../../src/jobs/index.ts";
import { createReportHandlers, createRoles, createTask, previousReport, reportProtocol, roleTimers } from "../../src/roles/index.ts";
import type { ReportHandlerRegistry, ReportSectionHandler } from "../../src/roles/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import { MINUTE, rig, rolesFile } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

interface Again {
  ctx: Ctx;
  queue: Queue;
  handlers: ReportHandlerRegistry;
}

/** Another process of the same company: the queue with the report protocol, as the composition root makes it. */
function reopened(r: Rig): Again {
  const ctx = r.world.reopen();
  const handlers = createReportHandlers();
  const acceptSteps: AcceptStep[] = [];
  const queue = createQueue(ctx, { acceptSteps });
  acceptSteps.push(reportProtocol(handlers, queue));
  return { ctx, queue, handlers };
}

test("a prompt is stored whole: a restart and a change of the file leave a job that waits as it was", (t) => {
  const r = rig(t);
  const queued = r.task();
  const before = queued.prompt;
  // The operator changes the company while the job waits: another charter, another rule.
  r.world.write("company/roles/researcher/charter.md", "# Another charter\n\nRead nothing.\n");
  const file = rolesFile();
  (file.roles[0] as Record<string, unknown>).rules = ["Say where every number comes from."];
  r.world.write("company/config/roles.json", JSON.stringify(file));

  const { ctx, queue } = reopened(r);
  assert.equal(queue.get(queued.id)?.prompt, before, "the job that waits keeps the prompt it was queued with (D61)");
  // A task queued now has the file as it is now.
  const next = createTask(ctx, queue, { role: "researcher", origin: "operator" });
  assert.notEqual(next.prompt, before);
  assert.ok(next.prompt?.includes("- Say where every number comes from."));
  assert.equal(next.prompt?.includes("Never give a number without its source."), false);
});

test("memory survives a restart: a report that is there is named by the next process, and one that is gone is not", async (t) => {
  const r = rig(t);
  const done = await r.finished();
  const { ctx, queue } = reopened(r);
  assert.equal(previousReport(ctx, "researcher"), done.writes[0]);
  const next = createTask(ctx, queue, { role: "researcher", origin: "operator" });
  assert.ok(next.prompt?.includes(`- Your previous report, what you said last time: ${done.writes[0]}. Read it first: this task may continue it.`));
  rmSync(r.file(done.writes[0]));
  assert.equal(previousReport(ctx, "researcher"), null);
});

test("the role timer after a restart: the operator's spec and switch are kept, a moment missed fires once, and never two tasks of one default", async (t) => {
  const r = rig(t);
  r.registerTimers();
  r.timers.set("role:researcher", { spec: { kind: "interval", everyMinutes: 15 }, enabled: true });
  // The server is down over a moment.
  r.world.clock.advance(20 * MINUTE);

  // A restart: the definitions are made again, and registered again on the row that is there.
  const { ctx, queue } = reopened(r);
  const timers = createTimers(ctx);
  for (const definition of roleTimers(ctx, createRoles(ctx), queue)) timers.register(definition);
  const row = timers.get("role:researcher");
  assert.deepEqual([row?.spec, row?.enabled], [{ kind: "interval", everyMinutes: 15 }, true], "a row that is there keeps the operator's spec and its switch (§7.4)");
  // The moment missed fires once, at the first check, and queues one task.
  assert.deepEqual(timers.check().map((one) => [one.id, one.result]), [["role:researcher", { note: "task j-1 queued" }]]);
  assert.deepEqual(timers.check(), [], "a moment fires at most once");
  // While the task waits, the next moments skip.
  r.world.clock.advance(15 * MINUTE);
  assert.deepEqual(timers.check().map((one) => one.result), [{ skipped: "a task of the researcher role waits already or is with a worker" }]);

  // Two processes, two timers, one ledger: of two looks at one moment, one queues the task.
  const report = queue.get("j-1")?.writes[0] ?? "";
  r.world.write(report, "# Report\n");
  await queue.lease("j-1", "ann");
  await queue.complete("j-1", report);
  r.world.clock.advance(15 * MINUTE);
  const thirdCtx = r.world.reopen();
  const thirdQueue = createQueue(thirdCtx);
  const thirdTimers = createTimers(thirdCtx);
  for (const definition of roleTimers(thirdCtx, createRoles(thirdCtx), thirdQueue)) thirdTimers.register(definition);
  const fired = [...timers.check(), ...thirdTimers.check()];
  assert.deepEqual(fired.map((one) => one.result), [{ note: "task j-2 queued" }]);
  assert.deepEqual(
    queue
      .list({ kind: "task" })
      .map((one) => one.id)
      .sort(),
    ["j-1", "j-2"],
  );
});

test("a delegation keeps its parent across a restart: a parent that ends cancelled takes its child with it", async (t) => {
  const r = rig(t);
  const manager = await r.hold(r.task("editor", { task: "Judge the draft." }));
  const child = createTask(r.world.ctx, r.queue, { role: "writer", task: "Rewrite.", parent: manager.id, as: "ann", origin: "operator" });

  const { queue } = reopened(r);
  assert.equal(queue.get(child.id)?.parentId, manager.id);
  // The operator cancels the manager's task while it is with its worker: the child follows once the parent has ended.
  queue.cancel(manager.id);
  assert.equal(queue.get(child.id)?.status, "queued", "not before the parent has ended");
  r.world.clock.advance(31 * MINUTE);
  assert.equal(queue.expire(), 1, "the lease of the parent ran out: it is cancelled, as was asked");
  assert.deepEqual([queue.get(manager.id)?.status, queue.get(child.id)?.status], ["cancelled", "cancelled"]);
});

test("a report refused before a restart leaves the job with its worker, and a report that comes again is read as a whole", async (t) => {
  const r = rig(t);
  const followUps: ReportSectionHandler = {
    heading: "Follow-ups",
    handle(section, tools) {
      tools.openTodo({ title: "From the handler", origin: "report" });
      if (section.lines[0] === "wrong") throw new Refusal(409, "name the draft");
    },
  };
  r.handlers.register(followUps);
  const job = r.task();
  await r.hold(job, "# Report\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\nwrong\n");
  const refusedAsBefore = (error: unknown): boolean => error instanceof Refusal && error.status === 409 && error.message === 'section "Follow-ups": name the draft';
  await assert.rejects(r.queue.complete(job.id, r.report(job)), refusedAsBefore);

  // The session dies here. Another process finds the job still with its worker, and nothing of the refused report.
  const { queue, handlers } = reopened(r);
  handlers.register(followUps);
  assert.deepEqual([queue.get(job.id)?.status, queue.get(job.id)?.leasedBy, queue.get(job.id)?.result], ["leased", "ann", null]);
  assert.deepEqual(queue.list({ kind: "todo" }), []);
  // The worker, back under the same name, writes what the message named and reports again.
  r.world.write(r.report(job), "# Report\n\nNeeds the operator: Approve the draft\n\n## Follow-ups\nright\n");
  const done = await queue.complete(job.id, r.report(job));
  assert.deepEqual([done.status, done.result?.todos.length], ["done", 2]);
  assert.deepEqual(
    queue.list({ kind: "todo" }).map((one) => [one.title, one.parentId]),
    [
      ["Approve the draft", job.id],
      ["From the handler", job.id],
    ],
  );
});

test("a to-do a report opened keeps its parent across a restart, and the operator ends it in a new process", async (t) => {
  const r = rig(t);
  const job = r.task();
  await r.hold(job, "Needs the operator: Approve the draft\n");
  await r.queue.complete(job.id, r.report(job));
  const { queue } = reopened(r);
  const todo = queue.list({ kind: "todo" })[0];
  assert.deepEqual([todo.parentId, todo.origin, todo.note], [job.id, "report", `asked for by the researcher job ${job.id}: ${job.title}`]);
  // The report is never read again: nothing more is opened.
  assert.equal(queue.list({ kind: "todo" }).length, 1);
  const ended = queue.finishTodo(todo.id);
  assert.deepEqual([ended.status, ended.note], ["done", `asked for by the researcher job ${job.id}: ${job.title}`]);
});

test("two processes never give one id twice", (t) => {
  const r = rig(t);
  const { ctx, queue } = reopened(r);
  const first = createTask(ctx, queue, { role: "researcher", origin: "operator" });
  const second = r.task();
  assert.deepEqual([first.id, second.id], ["j-1", "j-2"]);
  assert.deepEqual(new Set([first.writes[0], second.writes[0]]).size, 2, "two jobs never share a report");
});
