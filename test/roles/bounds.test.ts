// The bounds and the names of a task (§6.6.7, §7.5): the caps of the text given with a task and of
// the whole prompt, refused with their numbers and before anything is written; the paths of the
// reports, filled; the title of a task; and the text a task is given, when none is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { query } from "../../src/core/index.ts";
import { buildTickPrompt, reportPath } from "../../src/roles/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { dayOf, rig, section, tickSpec } from "./helpers/rig.ts";

test("12. the caps: a task text too long, a whole prompt too long: two refusals with their numbers", (t) => {
  const r = rig(t);
  const most = "the most is 6000 characters in 80 lines: split it into tasks";
  refusal(() => r.task("researcher", { task: "x".repeat(6001) }), 400, `the task text is 6001 characters in 1 lines; ${most}`);
  refusal(() => r.task("researcher", { task: Array.from({ length: 81 }, () => "x").join("\n") }), 400, `the task text is 161 characters in 81 lines; ${most}`);
  // The text is counted as it is kept: trimmed, and without its empty lines.
  const atCap = r.task("researcher", { task: `  ${"x".repeat(6000)}  \n\n` });
  assert.deepEqual(atCap.task, ["x".repeat(6000)], "the cap itself is allowed");
  // The refusals wrote nothing and spent no id.
  assert.deepEqual(r.queue.list().map((one) => one.id), ["j-1"]);
  assert.equal(r.messages().length, 1);

  // The whole prompt: the company's cap, and what to give.
  const small = rig(t, { world: { company: { limits: { promptChars: 1000 } } } });
  const error = refusal(() => small.task(), 400, /^the prompt is (\d+) characters; the most is 1000: give a shorter task \(6000 characters\) or fewer lines to read$/);
  assert.ok(Number(/\d+/.exec(error.message)?.[0]) > 1000, "the numbers say how far over");
  assert.deepEqual(small.queue.list(), []);
  assert.deepEqual(query(small.world.ctx.ledger, "SELECT value FROM counters WHERE name = 'job'"), [], "the refusal spent no id");
  // A shorter task does not help past a cap that the fixed parts of a prompt already exceed.
  const tight = rig(t, { world: { company: { limits: { promptChars: 1000, taskChars: 100 } } } });
  refusal(() => tight.task("researcher", { task: "Write." }), 400, /^the prompt is \d+ characters; the most is 1000: give a shorter task \(100 characters\) or fewer lines to read$/);
  // A tick is held to the whole prompt's cap as well.
  refusal(
    () => buildTickPrompt(small.world.ctx, small.roles.get("researcher"), tickSpec(), { runId: "r-1", jobId: "j-1" }),
    400,
    /^the prompt is \d+ characters; the most is 1000: give a shorter task \(6000 characters\) or fewer lines to read$/,
  );
  // A title is the one thing of a prompt that is cut, and never refused (§7.5).
  const titled = r.task("researcher", { title: "t".repeat(250), task: "Write." });
  assert.equal(titled.title.length, 200);
  assert.ok(titled.prompt?.startsWith(`# Task ${titled.id}: ${"t".repeat(200)}\n`), "the heading shows the title the job keeps");
});

test("14. reportPath: <day> is the local day of the queueing, <job> the id, <role> the role", () => {
  assert.equal(reportPath("writer", "company/reports/<role>/<day>-<job>.md", Date.parse("2026-01-15T23:30:00.000Z"), "j-7"), `company/reports/writer/${dayOf(Date.parse("2026-01-15T23:30:00.000Z"))}-j-7.md`);
  // As often as they are named; and nothing else is touched.
  assert.equal(reportPath("writer", "company/<day>/<day>-<job>_of_<role>/<role>/x.txt", 0, "j-7"), `company/${dayOf(0)}/${dayOf(0)}-j-7_of_writer/writer/x.txt`);
  assert.equal(reportPath("writer", "company/runs/<run>/x.md", 0, "j-7"), "company/runs/<run>/x.md", "<run> is filled by a tick's builder alone");
  assert.equal(reportPath("writer", "company/notes/<DAY>-<Job>.md", 0, "j-7"), "company/notes/<DAY>-<Job>.md");
  assert.equal(reportPath("writer", "company/notes/fixed.txt", 0, "j-7"), "company/notes/fixed.txt");
});

test("15. the title of a task with none given: <name> — <day> for the default task; the first line cut at 80 characters for a text", (t) => {
  const r = rig(t);
  assert.equal(r.task().title, `Researcher — ${dayOf(r.t0)}`);
  // The day is the local day the task was queued.
  r.world.clock.advance(36 * 60 * 60_000);
  assert.equal(r.task().title, `Researcher — ${dayOf(r.world.clock.now())}`);
  // A text: its first line, trimmed.
  assert.equal(r.task("researcher", { task: "  First line of the text.  \nSecond line.\n" }).title, "First line of the text.");
  assert.equal(r.task("researcher", { task: "\n\n  First line.\n" }).title, "First line.", "empty lines before it are no line");
  assert.equal(r.task("editor", { task: "Judge the draft." }).title, "Judge the draft.");
  // Cut at 80 characters, the last of which says so.
  const long = `${"a".repeat(79)}${"b".repeat(21)}`;
  const cut = r.task("researcher", { task: long });
  assert.equal(cut.title, `${"a".repeat(79)}…`);
  assert.equal(cut.title.length, 80);
  assert.equal(r.task("researcher", { task: "a".repeat(80) }).title, "a".repeat(80), "80 characters is not over");
  // The cut does not split a character that is written with two units.
  const wide = r.task("researcher", { task: `${"a".repeat(79)}😀${"b".repeat(9)}` });
  assert.equal(wide.title, `${"a".repeat(79)}…`);
  const wider = r.task("researcher", { task: "😀".repeat(41) });
  assert.equal(wider.title, `${"😀".repeat(39)}…`);
  // The task keeps its text whole: only the title is cut.
  assert.equal(cut.task[0], long);
  // A title given is kept: one line, and at most 200 characters (§6.2.13).
  assert.equal(r.task("researcher", { title: "  Chosen\n title ", task: "Do it." }).title, "Chosen title");
  // A text given that is the role's default task is the default task, by its title as by its lines.
  assert.equal(r.task("researcher", { task: r.roles.get("researcher").defaultTask.join("\n") }).title, `Researcher — ${dayOf(r.world.clock.now())}`);
});

test("16. createTask for a role without a default task and without a text: the refusal says to give the task", (t) => {
  const r = rig(t);
  for (const task of [undefined, "", "  \n  "]) {
    refusal(() => r.task("editor", { task }), 400, "the editor role has no default task: give the text of the task");
  }
  assert.deepEqual(r.queue.list(), [], "nothing was queued");
  assert.deepEqual(r.messages(), []);
  // A text that says nothing falls back on the default task of a role that has one.
  assert.deepEqual(r.task("researcher", { task: "  \n " }).task, ["Read what your previous report left open and write today's report."]);
  // The text is kept as lines: trimmed, and without the empty ones.
  const job = r.task("editor", { task: " Judge the draft. \n\n Say which claim is weakest.\n" });
  assert.deepEqual(job.task, ["Judge the draft.", "Say which claim is weakest."]);
  assert.deepEqual(section(job.prompt ?? "", "## The task"), ["Judge the draft.", "Say which claim is weakest."]);
});
