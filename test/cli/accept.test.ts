// What the company's modules add to the acceptance of a report (§6.8, §6.9), on the one road on which
// the command line accepts one: `tick done --ok`. There the command line does what the page does: the
// validator of the job's role looks at the files, and a handler of a report section runs inside the
// accepting transaction. Every other command asks for nothing of the modules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ForemanError, Refusal } from "../../src/core/index.ts";
import { createValidatorRegistry } from "../../src/jobs/index.ts";
import type { ReportSectionHandler } from "../../src/roles/index.ts";
import { jobOf, noModule, rig } from "./helpers/rig.ts";

/** A report with its findings, and after them the sections a module acts on. */
const REPORT = "# Report\n\n## Findings\n\nAll is well.\n";
const FINDINGS = "## Findings";

test("6d. a validator the company registered for the role of the job refuses a report with what to fix, and the job stays with the worker; after the fix the report is accepted; a validator of another role is not asked", async (t) => {
  const r = rig(t);
  const looked: string[] = [];
  const validators = createValidatorRegistry();
  // A validator may be asynchronous (§6.8): the command waits for it as the page does.
  validators.set("writer", async (input) => {
    looked.push(input.job.id);
    const report = input.files[0];
    return report.text.includes(FINDINGS) ? [] : [`${report.path}: the report has no "${FINDINGS}" section`];
  });
  r.wire({ extensions: () => noModule({ validators: () => validators }) });
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  assert.deepEqual(looked, [], "nothing is looked at before a report is made");

  // The built-in check finds nothing wrong; the validator does, and its line is the refusal.
  r.write(task.writes[0], "# Report\n\nAll is well.\n");
  const refused = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.line, { ok: false, command: "tick done", error: `${task.id} is not accepted: ${task.writes[0]}: the report has no "${FINDINGS}" section` });
  assert.equal(r.queue.get(task.id)?.status, "leased", "the job stays with the worker, who fixes what the message names and reports again");

  r.write(task.writes[0], REPORT);
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(done.code, 0, done.raw);
  assert.equal(jobOf(done.line).status, "done");
  assert.deepEqual(looked, [task.id, task.id], "the validator looked at each report");
  assert.deepEqual(r.calls.map((one) => [one.which, one.root]), [["extensions", r.root], ["extensions", r.root]], "read for each report that would be accepted, with the root as it was resolved");

  // A validator is registered per role: the editor's own looks at the editor's reports alone.
  const editors: string[] = [];
  validators.set("editor", (input) => {
    editors.push(input.job.id);
    return [];
  });
  const other = r.task("editor");
  await r.run("tick", "next", "--as", "ben", "--role", "editor");
  r.write(other.writes[0], "# Report\n\nNothing to find.\n");
  assert.equal((await r.run("tick", "done", other.id, "--ok", other.writes[0])).code, 0, "a report with no findings is the editor's validator's to judge, and it says nothing");
  assert.deepEqual(editors, [other.id]);
  assert.equal(looked.length, 2, "the writer's validator was not asked for the editor's report");
});

test("6e. a handler of a report section runs where a server runs it: it queues through the tools; one that refuses refuses the report with the line of §6.9, and nothing of the report is kept; a report without the section calls none", async (t) => {
  const r = rig(t);
  const seen: string[] = [];
  const followUps: ReportSectionHandler = {
    // A heading is matched in any case (§6.9).
    heading: "Follow-ups",
    handle(section, tools) {
      seen.push(section.text);
      for (const line of section.lines) tools.createTask({ role: "editor", title: line.replace(/^-\s*/, "") });
    },
  };
  const verdict: ReportSectionHandler = {
    heading: "Verdict",
    handle() {
      throw new Refusal(409, "the verdict is not JSON");
    },
  };
  r.wire({ extensions: () => noModule({ reportHandlers: () => [followUps, verdict] }) });
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  const before = r.queue.list().length;

  // Both sections: the first queues a task, the second refuses. One transaction: nothing of the report is kept.
  r.write(task.writes[0], `${REPORT}\n## FOLLOW-UPS\n\n- Read the appendix\n\n## Verdict\n\nmaybe\n`);
  const refused = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.line, { ok: false, command: "tick done", error: 'section "Verdict": the verdict is not JSON' });
  assert.equal(r.queue.get(task.id)?.status, "leased");
  assert.equal(r.queue.list().length, before, "the task the first handler queued is undone with the report");
  assert.deepEqual(seen, ["- Read the appendix"]);

  // Without the section nobody vouched for: the report is accepted, the follow-up is queued, and a line for the operator opens a to-do.
  r.write(task.writes[0], `${REPORT}\nNeeds the operator: choose the colour\n\n## follow-ups\n\n- Read the appendix\n`);
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(done.code, 0, done.raw);
  assert.deepEqual(
    r.queue.list({ role: "editor" }).map((one) => [one.title, one.origin, one.parentId, one.status]),
    [["Read the appendix", "report", null, "queued"]],
    "a task of a handler is of origin report, and never a delegation (§6.9)",
  );
  assert.equal((jobOf(done.line).result as { todos: string[] }).todos.length, 1, "the kernel's report protocol ran in the same acceptance");

  // A refusal of a tool that the handler lets through refuses the report with the tool's own message.
  const refusing: ReportSectionHandler = {
    heading: "Follow-ups",
    handle(_section, tools) {
      tools.createTask({ role: "nobody", title: "For a role that is not in the file" });
    },
  };
  r.wire({ extensions: () => noModule({ reportHandlers: () => [refusing] }) });
  const second = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(second.writes[0], `${REPORT}\n## Follow-ups\n\n- Anything\n`);
  const toolRefused = await r.run("tick", "done", second.id, "--ok", second.writes[0]);
  assert.equal(toolRefused.code, 1);
  assert.equal(toolRefused.line.error, 'section "Follow-ups": no role "nobody": the roles are writer, editor, reviewer');
  assert.equal(r.queue.get(second.id)?.status, "leased");

  // Two handlers of one heading are refused as the registry refuses them (§6.9): before anything is accepted, and the line names the heading.
  r.wire({ extensions: () => noModule({ reportHandlers: () => [followUps, { ...followUps, heading: "Follow-Ups" }] }) });
  const twice = await r.run("tick", "done", second.id, "--ok", second.writes[0]);
  assert.equal(twice.code, 1);
  assert.deepEqual(twice.line, { ok: false, command: "tick done", error: 'a report handler for the heading "Follow-Ups" is registered twice: one heading, one handler' });
  assert.equal(r.queue.get(second.id)?.status, "leased", "nothing was accepted");
  assert.equal(seen.length, 2, "and no handler ran");

  // A report without the section calls nothing.
  r.wire({ extensions: () => noModule({ reportHandlers: () => [followUps] }) });
  r.write(second.writes[0], "# Report\n\nNothing to follow up.\n");
  assert.equal((await r.run("tick", "done", second.id, "--ok", second.writes[0])).code, 0);
  assert.equal(seen.length, 2, "the handler was called for the two reports that had its section, and for no other");
  assert.equal(r.queue.list({ role: "editor" }).length, 1);
});

test("6f. only the road that accepts a report asks for the extensions: with a module that cannot be loaded a worker still leases and reports a failure, and the report that would be accepted says the error line", async (t) => {
  const r = rig(t);
  const said = "company/modules/desk.ts: the module threw when imported";
  r.wire({ extensions: () => Promise.reject(new ForemanError("app.module", said)) });
  const first = r.task();
  const second = r.task();
  // Everything that accepts nothing goes on.
  assert.equal((await r.run("job", "list")).code, 0);
  assert.equal(jobOf((await r.run("tick", "next", "--as", "ann")).line).id, first.id);
  r.write(first.writes[0], REPORT);
  const refused = await r.run("tick", "done", first.id, "--ok", first.writes[0]);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.line, { ok: false, command: "tick done", error: said });
  assert.equal(r.queue.get(first.id)?.status, "leased", "nothing was accepted and nothing was ended");
  // A failure is reported without a look at any file: the worker is not left with a job it cannot end.
  const failed = await r.run("tick", "done", first.id, "--fail", "the module of the company cannot be loaded");
  assert.equal(failed.code, 0, failed.raw);
  assert.equal(r.queue.get(first.id)?.status, "queued");
  assert.equal(jobOf((await r.run("worker", "--as", "ben")).line).id, second.id);
  for (const argv of [["task", "add", "writer", "Later."], ["todo", "add", "Something"], ["run", "start"], ["timer", "list"], ["role", "list"], ["job", "cancel", first.id]]) {
    assert.equal((await r.run(...argv)).code, 0, argv.join(" "));
  }
  assert.deepEqual(r.calls.map((one) => one.which), ["extensions"], "asked for once: for the one report that would be accepted");

  // A rejection with the code of a locked ledger is the error line here: doctor alone makes it a finding (§6.20).
  const held = "the ledger file is held by another process (database is locked): close what holds it, or wait and try again";
  r.wire({ extensions: () => Promise.reject(new ForemanError("ledger.locked", held)) });
  // `second` is leased to ben still: a report of it would be accepted, and it is the extensions that refuse first.
  assert.deepEqual((await r.run("tick", "done", second.id, "--ok", second.writes[0])).line, { ok: false, command: "tick done", error: held });
  assert.equal(r.queue.get(second.id)?.status, "leased", "nothing was accepted and nothing was ended");
});

test("6g. wired, with a company that has no module: a report is accepted as without the wiring, to-dos of its lines included", async (t) => {
  const r = rig(t);
  r.wire();
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], "# Report\n\nNeeds the operator: choose the colour\n");
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(done.code, 0, done.raw);
  assert.equal((jobOf(done.line).result as { todos: string[] }).todos.length, 1);
  assert.deepEqual(r.calls.map((one) => one.which), ["extensions"], "`tick next` asks for nothing: only the acceptance does");
});
