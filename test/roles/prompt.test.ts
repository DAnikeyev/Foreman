// The prompt of a job (§6.6): built once when the job is queued, with its sections in their order and
// their exact texts. It names the charter, the report the role wrote last and the standing
// instructions; its last rule says what the kernel itself found in the text of the task; every command
// string comes from the company file. The caps are in bounds.test.ts.
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { sep } from "node:path";
import { test } from "node:test";
import { buildTickPrompt, createTask, hasAuthority, previousReport } from "../../src/roles/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { COMPANY, dayOf, rig, rolesFile, section, sections, tickSpec } from "./helpers/rig.ts";

const CHARTER_LINE = "- Your charter. Read it first; it holds the rules of your role: company/roles/researcher/charter.md";
const NO_CHARTER = "- You have no charter: the task below is all that is asked of you.";
const OWN_REPORT = "- Your charter may name a report. This job has a report of its own: the first file below, with the job's id in its name.";
const SAYS = 'Authority: this job says "apply". Make exactly the changes it names, and no others; nothing leaves this machine that the task does not name.';
const DOES_NOT =
  'Authority: this job does not say "apply". Change nothing but the files to write above; nothing leaves this machine. Whatever else you would change, propose in the report.';
const ASKS =
  'Every line of the report that begins with "Needs the operator:" becomes a to-do for the operator, with the rest of the line as its title. Write one such line for each thing only the operator can do.';

const rootOf = (root: string): string => `- Repository root. Run every command from there: ${root.split(sep).join("/")}`;
const whereOf = (prompt: string | null): string[] => sections(prompt ?? "")[2].split("\n");
/** The prompt's size, as the job keeps it: `promptChars` is the length of the prompt. */
const sized = (prompt: string | null, chars: number | null): void => assert.equal(chars, prompt?.length);

test("4. the prompt of a task has the sections of §6.6.2 in their order, with the exact texts", (t) => {
  const r = rig(t);
  const job = r.task();
  const day = dayOf(r.t0);
  const report = `company/reports/researcher/${day}-j-1.md`;
  const done = `foreman tick done j-1 --ok ${report}`;
  const expected = [
    `# Task j-1: Researcher — ${day}`,
    `One bounded piece of work for ${COMPANY}. Do only this, change nothing else, then report.`,
    [rootOf(r.world.root), CHARTER_LINE, "- Your role: researcher", OWN_REPORT].join("\n"),
    ["## The task", "Read what your previous report left open and write today's report."].join("\n"),
    ["## What to read", "- Your charter says what to read. Read all of it, in its order, before you write."].join("\n"),
    ["## The exact files to write. No others.", `- ${report}: A report: findings with their sources, open questions`].join("\n"),
    ["## Rules", "- Never give a number without its source.", `- ${DOES_NOT}`].join("\n"),
    ["## The exact commands to run, in order", `1. ${done}`].join("\n"),
    [
      "## How to report",
      `${done} checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.`,
      ASKS,
      'If the work cannot be finished: foreman tick done j-1 --fail "the reason, in one line".',
    ].join("\n"),
  ];
  assert.equal(job.prompt, `${expected.join("\n\n")}\n`);
  // One empty line between two sections, a line break at the end, and no other section.
  assert.deepEqual(sections(job.prompt ?? ""), expected);
  assert.equal(job.prompt?.includes("\n\n\n"), false);
  sized(job.prompt, job.promptChars);
  // A prompt names paths, never a content: the charter is a path, and no number of the ledger is in it.
  assert.equal(job.prompt?.includes("Read the sources under"), false, "the charter's text is not in the prompt");
  // The job keeps the lines it asked and the files it names, with their placeholders filled.
  assert.deepEqual(
    [job.kind, job.status, job.origin, job.role, job.title, job.task, job.writes, job.promptChars],
    ["task", "queued", "operator", "researcher", `Researcher — ${day}`, ["Read what your previous report left open and write today's report."], [report], job.prompt?.length],
  );
});

test("4b. the prompt of a tick has the ten sections: the run it belongs to, what to read and what not to read", (t) => {
  const r = rig(t);
  const role = r.roles.get("researcher");
  const built = buildTickPrompt(
    r.world.ctx,
    role,
    tickSpec({ writes: [{ path: "company/runs/<run>/verdict.md", shape: "The verdict" }] }),
    { runId: "r-7", jobId: "j-3" },
  );
  const report = "company/runs/r-7/verdict.md";
  const done = `foreman tick done j-3 --ok ${report}`;
  assert.deepEqual(sections(built.prompt), [
    "# Tick j-3: Judge the draft",
    `One bounded piece of work for ${COMPANY}. Do only this, change nothing else, then report.`,
    // No line of a previous report for a tick: a tick writes no memory (§6.6.5).
    [rootOf(r.world.root), CHARTER_LINE, "- Your role: researcher", "- The run this job belongs to: r-7; its stage: verdict."].join("\n"),
    ["## The task", "Judge the draft.", "Say which claim is weakest."].join("\n"),
    // The placeholders of a tick's paths are filled, `<run>` with the id of its run.
    ["## What to read", "company/runs/r-7/draft.md"].join("\n"),
    ["## What not to read", "company/state: the ledger says nothing a verdict needs"].join("\n"),
    ["## The exact files to write. No others.", `- ${report}: The verdict`].join("\n"),
    // The role's rules, then the stage's, then the authority rule, which says what the stage's field says.
    ["## Rules", "- Never give a number without its source.", "- A verdict names its evidence.", `- ${DOES_NOT}`].join("\n"),
    // The commands of a stage are lines of text: never filled, so `<run>` stays as it was written (§6.5.4).
    ["## The exact commands to run, in order", "1. node --check company/runs/<run>/verdict.json", `2. ${done}`].join("\n"),
    ["## How to report", `${done} checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.`, ASKS, 'If the work cannot be finished: foreman tick done j-3 --fail "the reason, in one line".'].join("\n"),
  ]);
  assert.deepEqual(built.writes, [report]);

  // A stage that says apply, with nothing not to read, no reads, and a report that is not markdown.
  const bare = buildTickPrompt(
    r.world.ctx,
    role,
    tickSpec({ authority: "apply", reads: [], notReads: [], commands: [], rules: [] }),
    { runId: "r-7", jobId: "j-4" },
  );
  const blocks = sections(bare.prompt);
  assert.deepEqual(
    blocks.map((block) => block.split("\n")[0]),
    ["# Tick j-4: Judge the draft", `One bounded piece of work for ${COMPANY}. Do only this, change nothing else, then report.`, rootOf(r.world.root), "## The task", "## What to read", "## The exact files to write. No others.", "## Rules", "## The exact commands to run, in order", "## How to report"],
    "no section of what not to read when there is nothing in it",
  );
  assert.deepEqual(section(bare.prompt, "## What to read"), ["- Whatever the task names."]);
  assert.deepEqual(section(bare.prompt, "## Rules"), ["- Never give a number without its source.", `- ${SAYS}`]);
  assert.deepEqual(section(bare.prompt, "## The exact commands to run, in order"), ["1. foreman tick done j-4 --ok company/runs/r-7/verdict.json"]);
  // A report that is not markdown is not read for lines that ask for the operator: the section says nothing of them.
  assert.deepEqual(section(bare.prompt, "## How to report"), [
    "foreman tick done j-4 --ok company/runs/r-7/verdict.json checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.",
    'If the work cannot be finished: foreman tick done j-4 --fail "the reason, in one line".',
  ]);
  assert.deepEqual(built.writes, ["company/runs/r-7/verdict.md"]);

  // A tick is held to what a prompt may hold, and to the cap of the text of its task.
  const ids = { runId: "r-7", jobId: "j-5" };
  refusal(() => buildTickPrompt(r.world.ctx, role, { ...tickSpec(), task: [] }, ids), 400, 'the stage "verdict" needs at least one line in its task');
  refusal(() => buildTickPrompt(r.world.ctx, role, { ...tickSpec(), writes: [] }, ids), 400, "a job needs at least one file to write");
  refusal(() => buildTickPrompt(r.world.ctx, role, { ...tickSpec(), task: ["x".repeat(6001)] }, ids), 400, "the task text is 6001 characters in 1 lines; the most is 6000 characters in 80 lines: split it into tasks");
});

test("every command string comes from the company file: none is written in the kernel (§6.5.3)", (t) => {
  const r = rig(t, {
    world: {
      company: {
        cli: "node fm.js",
        commands: { done: "node fm.js close {job} on {file}", fail: "node fm.js give-up {job}: {reason}", delegate: "node fm.js hand {role} {task} from {job} to {worker}" },
      },
    },
  });
  const job = r.task("editor", { task: "Judge the draft." });
  const report = job.writes[0];
  const prompt = job.prompt ?? "";
  assert.deepEqual(section(prompt, "## The exact commands to run, in order"), ["1. node --version", `2. node fm.js close ${job.id} on ${report}`]);
  // The files of the role, in their order: the report first.
  assert.deepEqual(section(prompt, "## The exact files to write. No others."), [`- ${report}: A verdict`, `- company/notes/${job.id}.txt: The notes`]);
  assert.deepEqual(section(prompt, "## How to report"), [
    `node fm.js close ${job.id} on ${report} checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.`,
    ASKS,
    `If the work cannot be finished: node fm.js give-up ${job.id}: the reason, in one line.`,
  ]);
  // The grant line shows how to delegate, as the company writes it.
  assert.ok(
    prompt.includes(`- The operator granted these roles to you: writer. For them: node fm.js hand writer <the task> from ${job.id} to <your worker name>. For any other role this is refused: ask the operator.`),
  );
  assert.equal(prompt.includes("foreman tick"), false, "the command line by default is nowhere in it");
});

test("5. a role without a charter: the line that says so, and whatever the task names", (t) => {
  const r = rig(t);
  const prompt = r.task("writer").prompt ?? "";
  assert.deepEqual(whereOf(prompt), [rootOf(r.world.root), NO_CHARTER, "- Your role: writer"]);
  assert.deepEqual(section(prompt, "## What to read"), ["- Whatever the task names."]);
  assert.equal(prompt.includes("Your charter"), false, "no line speaks of a charter it has not");
});

test("6. a role with a previous report: the line names it; one without has no line", async (t) => {
  const r = rig(t);
  assert.equal(r.task().prompt?.includes("Your previous report, what you said last time"), false, "a role's first task has none");
  const done = await r.finished();
  const line = `- Your previous report, what you said last time: ${done.writes[0]}. Read it first: this task may continue it.`;
  // After the line of the role, before the line of the charter's report.
  assert.deepEqual(whereOf(r.task().prompt), [rootOf(r.world.root), CHARTER_LINE, "- Your role: researcher", line, OWN_REPORT]);
  assert.equal(previousReport(r.world.ctx, "researcher"), done.writes[0]);
  assert.equal(previousReport(r.world.ctx, "writer"), null, "a role that never reported");
  assert.equal(previousReport(r.world.ctx, "nobody"), null);
  assert.equal(r.task("writer").prompt?.includes("Your previous report, what you said last time"), false);
});

test("7. no standing instructions: no line; with the file, the line names it", async (t) => {
  const r = rig(t);
  const done = await r.finished();
  const previous = `- Your previous report, what you said last time: ${done.writes[0]}. Read it first: this task may continue it.`;
  const line = "- Your standing instructions, which stand over the task where the two differ: company/config/instructions.md";
  assert.equal(r.task().prompt?.includes("standing instructions"), false);
  // A folder where the file should be is no file.
  mkdirSync(r.file("company/config/instructions.md"), { recursive: true });
  assert.equal(r.task().prompt?.includes("standing instructions"), false);
  rmSync(r.file("company/config/instructions.md"), { recursive: true });
  r.world.write("company/config/instructions.md", "# Standing\n\nNothing leaves this machine.\n");
  // After the previous report and before the charter's: the order of §6.6.3.
  assert.deepEqual(whereOf(r.task().prompt), [rootOf(r.world.root), CHARTER_LINE, "- Your role: researcher", previous, line, OWN_REPORT]);
  // A tick has the line too, before the line of its run.
  const tick = buildTickPrompt(r.world.ctx, r.roles.get("researcher"), tickSpec(), { runId: "r-1", jobId: "j-9" });
  assert.deepEqual(whereOf(tick.prompt), [rootOf(r.world.root), CHARTER_LINE, "- Your role: researcher", line, "- The run this job belongs to: r-1; its stage: verdict."]);
  // The prompt names the file and never its content.
  assert.equal(tick.prompt?.includes("Nothing leaves"), false);

  // Where the company put them.
  const other = rig(t, { world: { company: { paths: { instructions: "company/rules.md" } }, files: { "company/rules.md": "# Rules\n" } } });
  assert.ok(other.task().prompt?.includes("- Your standing instructions, which stand over the task where the two differ: company/rules.md"));
});

/** The rules of a task's prompt, as the queue stored it. */
const rulesOf = (job: { prompt: string | null }): string[] | undefined => section(job.prompt ?? "", "## Rules");

test("8. a task whose text has apply, and one without: the two authority rules, the last rule of the prompt", (t) => {
  const r = rig(t);
  assert.deepEqual(rulesOf(r.task("researcher", { task: "Apply the change to the README." })), ["- Never give a number without its source.", `- ${SAYS}`]);
  assert.deepEqual(rulesOf(r.task("researcher", { task: "Propose a change to the README." })), ["- Never give a number without its source.", `- ${DOES_NOT}`]);
  // A role without a rule of its own still has the authority rule.
  assert.deepEqual(rulesOf(r.task("writer", { task: "Apply the edit." })), [`- ${SAYS}`]);
  // The word, as a whole word, in any case: and no other word that holds it.
  for (const text of ["Apply it.", "APPLY IT", "Please apply now.", "Re-apply the patch.", "apply."]) {
    assert.equal(hasAuthority([text]), true, text);
    assert.equal(hasAuthority(["One line.", text, "Another."]), true, text);
  }
  for (const text of ["Reapply it.", "An application form.", "Applied yesterday.", "apply_now", "misapply", "No word here."]) {
    assert.equal(hasAuthority([text]), false, text);
  }
  assert.equal(hasAuthority([]), false);
});

test("9. a manager: the line of the grant, with the command to delegate with; a role that manages nothing has no line", (t) => {
  const r = rig(t);
  const job = r.task("editor", { task: "Judge the draft." });
  const grant = "- The operator granted these roles to you: writer. For them: foreman task add writer \"<the task>\" --parent j-1 --as <your worker name>. For any other role this is refused: ask the operator.";
  // The line of the charter's report comes before the grant (§6.6.3).
  assert.deepEqual(whereOf(job.prompt), [rootOf(r.world.root), "- Your charter. Read it first; it holds the rules of your role: company/roles/editor/charter.md", "- Your role: editor", OWN_REPORT, grant]);
  assert.equal(r.task().prompt?.includes("granted these roles"), false);
  assert.equal(r.task("writer").prompt?.includes("granted these roles"), false);
  // Of several roles granted, the manager names the one it delegates to.
  const file = rolesFile();
  (file.roles[1] as Record<string, unknown>).manages = ["writer", "researcher"];
  r.world.write("company/config/roles.json", JSON.stringify(file));
  const several = r.task("editor", { task: "Judge the draft." });
  assert.ok(
    several.prompt?.includes(
      `- The operator granted these roles to you: writer, researcher. For them: foreman task add <role> "<the task>" --parent ${several.id} --as <your worker name>. For any other role this is refused: ask the operator.`,
    ),
  );
});

test("10. a delegated task: the where line names the manager and the parent", async (t) => {
  const r = rig(t);
  const manager = await r.hold(r.task("editor", { task: "Judge the draft." }));
  const task = createTask(r.world.ctx, r.queue, { role: "writer", task: "Rewrite the second section.", parent: manager.id, as: "ann", origin: "operator" });
  assert.deepEqual(whereOf(task.prompt), [rootOf(r.world.root), NO_CHARTER, "- Your role: writer", `- This task was delegated by editor in job ${manager.id}.`]);
  assert.equal(task.parentId, manager.id);
  // Without a parent there is no such line.
  assert.equal(r.task("writer").prompt?.includes("delegated by"), false);
});
