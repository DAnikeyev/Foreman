// The prompt of a job (§6.6). It is built once, when the job is queued, and stored whole: self-contained
// and bounded. It names paths and commands, and carries no content of a file, no number of the ledger
// and no status. Its sections are fixed, and always in one order; every command string comes from the
// company file; and a part over its cap is refused with its numbers, for nothing of a prompt is ever
// cut but a title.
//
// A role is its charter and its files, not a session. The prompt names the charter and the report the
// role wrote last, and the standing instructions of the operator stand over the task where they differ.
import { statSync } from "node:fs";
import { sep } from "node:path";
import { ConfigError, fillCommand, queryOne, Refusal } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Job } from "../jobs/index.ts";
import { fileThere } from "./config.ts";
import type { BuiltPrompt, Role, RoleWrite, TickSpec } from "./types.ts";

/** The most lines the text of a task may hold (§6.6.7). Its most characters is the company's `limits.taskChars`. */
const TASK_LINES = 80;
/** A title is cut to this many characters (§6.2.13). */
const TITLE_CHARS = 200;
/** The first line of a text stands as a title up to this many characters (§7.5). */
const TEXT_TITLE_CHARS = 80;
/** A command string of the company file, as a message names where it comes from. */
const COMMAND_AT = "company/config/company.json";

/** The local day of a moment as a file name writes it, `YYYY-MM-DD`: from the calendar of the machine's zone, read through the injected clock (§2.3). */
export function localDay(ms: number): string {
  const date = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Fills `<day>`, `<job>` and `<role>` in a path; `at` is when the job was queued. */
export function reportPath(roleId: string, path: string, at: number, jobId: string): string {
  const values: Record<string, string> = { day: localDay(at), job: jobId, role: roleId };
  return path.replace(/<(day|job|role)>/g, (whole: string, word: string): string => values[word] ?? whole);
}

/** §6.6.5: the newest done task of the role whose report is still there. */
export function previousReport(ctx: Ctx, roleId: string): string | null {
  // The newest task that is done, as the page's newest task is newest: the last queued. A tick writes no memory, a failed task is none, and a report whose file is gone is none.
  const row = queryOne(
    ctx.ledger,
    "SELECT writes FROM jobs WHERE kind = 'task' AND role = ? AND status = 'done' ORDER BY createdAt DESC, rowid DESC LIMIT 1",
    [roleId],
  );
  let writes: unknown = [];
  try {
    writes = JSON.parse(String(row?.writes ?? "[]"));
  } catch {
    // Kept badly, or not at all: no report is named.
  }
  const report = Array.isArray(writes) ? writes[0] : undefined;
  return typeof report === "string" && fileThere(ctx, report) ? report : null;
}

/** Whether a task's text has the word "apply", as a whole word, in any case. */
export function hasAuthority(taskLines: string[]): boolean {
  return /\bapply\b/i.test(taskLines.join("\n"));
}

/** The most of a text that was cut, without splitting a character that is written with two units. */
function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const last = text.charCodeAt(most - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? most - 1 : most);
}

/** A title as a job and its prompt keep it: one line, and no longer than a title may be. */
export function jobTitle(title: string): string {
  return cut(typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "", TITLE_CHARS);
}

/** The first line of a text as the title of its task (§7.5): at most 80 characters, the last of which says that it was cut. */
export function shortTitle(line: string): string {
  return line.length > TEXT_TITLE_CHARS ? `${cut(line, TEXT_TITLE_CHARS - 1)}…` : line;
}

/** §6.6.7: the text of a task, in characters and in lines. Throws Refusal (400) with both numbers. */
function checkTaskText(ctx: Ctx, lines: string[]): void {
  const most = ctx.company.limits.taskChars;
  const chars = lines.join("\n").length;
  if (chars > most || lines.length > TASK_LINES) {
    throw new Refusal(
      400,
      `the task text is ${chars} characters in ${lines.length} lines; the most is ${most} characters in ${TASK_LINES} lines: split it into tasks`,
    );
  }
}

/** Whether the operator wrote standing instructions (§6.5.7): a file that is there. */
function standingInstructions(ctx: Ctx): boolean {
  try {
    return statSync(ctx.paths.instructions).isFile();
  } catch {
    return false;
  }
}

/** A charter that is given must be there (§6.5.4): the prompt names the path and never its content, and a worker would look for it in vain. Throws ConfigError. */
function checkCharter(ctx: Ctx, role: Role): void {
  if (role.charter !== null && !fileThere(ctx, role.charter)) {
    throw new ConfigError(
      `company/config/roles.json: the charter of the role "${role.id}" is not there: "${role.charter}" is no file under the company folder. Give the path of the role's markdown file, or null for a role without one`,
    );
  }
}

const STANDING = "- Your standing instructions, which stand over the task where the two differ:";

/** The last rule of every prompt (§6.6.5): what the kernel itself found in the text of a task, or what the stage says of a tick. */
function authorityRule(applies: boolean): string {
  return applies
    ? 'Authority: this job says "apply". Make exactly the changes it names, and no others; nothing leaves this machine that the task does not name.'
    : 'Authority: this job does not say "apply". Change nothing but the files to write above; nothing leaves this machine. Whatever else you would change, propose in the report.';
}

/** What a prompt is made of, before it is written out: every path is filled, and the two last lines are not in the lists. */
interface Outline {
  kind: "Task" | "Tick";
  id: string;
  title: string;
  where: string[];
  task: string[];
  reads: string[];
  notReads: string[];
  writes: RoleWrite[];
  /** Without the authority rule. */
  rules: string[];
  /** Without the report command. */
  commands: string[];
  /** The report: the first file to write. */
  report: string;
  /** Whether the lines of the report are read for what asks for the operator (§6.7). */
  asks: boolean;
  applies: boolean;
}

/** §6.6.2: the sections in their order, one empty line between two, a line break at the end. Throws Refusal (400) over the cap of the whole. */
function render(ctx: Ctx, part: Outline): string {
  const { cli } = ctx.company;
  const report = fillCommand(ctx.company.commands.done, { cli, job: part.id, file: part.report }, `${COMMAND_AT}: commands.done`);
  const giveUp = fillCommand(ctx.company.commands.fail, { cli, job: part.id }, `${COMMAND_AT}: commands.fail`);
  const block = (lines: string[]): string => lines.join("\n");
  const sections = [
    `# ${part.kind} ${part.id}: ${part.title}`,
    `One bounded piece of work for ${ctx.company.name}. Do only this, change nothing else, then report.`,
    block(part.where),
    block(["## The task", ...part.task]),
    block(["## What to read", ...part.reads]),
    // A tick without a line of what not to read has no section for it.
    ...(part.notReads.length > 0 ? [block(["## What not to read", ...part.notReads])] : []),
    block(["## The exact files to write. No others.", ...part.writes.map((write) => `- ${write.path}: ${write.shape}`)]),
    block(["## Rules", ...part.rules.map((rule) => `- ${rule}`), `- ${authorityRule(part.applies)}`]),
    block(["## The exact commands to run, in order", ...[...part.commands, report].map((command, index) => `${index + 1}. ${command}`)]),
    block([
      "## How to report",
      `${report} checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.`,
      // Only a markdown report is read for the lines that ask for the operator (§6.7).
      ...(part.asks
        ? [
            'Every line of the report that begins with "Needs the operator:" becomes a to-do for the operator, with the rest of the line as its title. Write one such line for each thing only the operator can do.',
          ]
        : []),
      `If the work cannot be finished: ${giveUp}.`,
    ]),
  ];
  const prompt = `${sections.join("\n\n")}\n`;
  const most = ctx.company.limits.promptChars;
  if (prompt.length > most) {
    throw new Refusal(
      400,
      `the prompt is ${prompt.length} characters; the most is ${most}: give a shorter task (${ctx.company.limits.taskChars} characters) or fewer lines to read`,
    );
  }
  return prompt;
}

/** The first three where lines, which every job has (§6.6.3): the root, the charter or its absence, and the role. */
function base(ctx: Ctx, role: Role): string[] {
  return [
    `- Repository root. Run every command from there: ${ctx.root.split(sep).join("/")}`,
    role.charter === null
      ? "- You have no charter: the task below is all that is asked of you."
      : `- Your charter. Read it first; it holds the rules of your role: ${role.charter}`,
    `- Your role: ${role.id}`,
  ];
}

/** §6.6. Throws Refusal (400) for a part over its cap, and ConfigError for a charter that is not there. */
export function buildTaskPrompt(ctx: Ctx, role: Role, job: { id: string; title: string; lines: string[]; parent: Job | null }): BuiltPrompt {
  checkCharter(ctx, role);
  checkTaskText(ctx, job.lines);
  const writes = role.writes.map((write) => ({ path: reportPath(role.id, write.path, ctx.clock(), job.id), shape: write.shape }));

  const where = [...base(ctx, role)];
  const previous = previousReport(ctx, role.id);
  if (previous !== null) where.push(`- Your previous report, what you said last time: ${previous}. Read it first: this task may continue it.`);
  if (standingInstructions(ctx)) where.push(`${STANDING} ${ctx.company.paths.instructions}`);
  if (role.charter !== null) {
    where.push("- Your charter may name a report. This job has a report of its own: the first file below, with the job's id in its name.");
  }
  if (role.manages.length > 0) {
    // Of one role granted there is nothing to choose; of several, the manager names the one it delegates to.
    const delegate = fillCommand(
      ctx.company.commands.delegate,
      { cli: ctx.company.cli, job: job.id, role: role.manages.length === 1 ? role.manages[0] : "<role>", task: "<the task>" },
      `${COMMAND_AT}: commands.delegate`,
    );
    where.push(`- The operator granted these roles to you: ${role.manages.join(", ")}. For them: ${delegate}. For any other role this is refused: ask the operator.`);
  }
  if (job.parent !== null) where.push(`- This task was delegated by ${job.parent.role ?? "a role that is gone"} in job ${job.parent.id}.`);

  const prompt = render(ctx, {
    kind: "Task",
    id: job.id,
    title: jobTitle(job.title),
    where,
    task: job.lines,
    reads: [role.charter === null ? "- Whatever the task names." : "- Your charter says what to read. Read all of it, in its order, before you write."],
    notReads: [],
    writes,
    rules: role.rules,
    commands: role.commands,
    report: writes[0].path,
    asks: true,
    applies: hasAuthority(job.lines),
  });
  return { prompt, writes: writes.map((write) => write.path) };
}

export function buildTickPrompt(ctx: Ctx, role: Role, tick: TickSpec, ids: { runId: string; jobId: string }): BuiltPrompt {
  checkCharter(ctx, role);
  if (tick.writes.length === 0) throw new Refusal(400, "a job needs at least one file to write");
  if (tick.task.length === 0) throw new Refusal(400, `the stage "${tick.stage}" needs at least one line in its task`);
  checkTaskText(ctx, tick.task);
  // A tick's paths hold `<run>` besides (§6.5.4): filled here, with the id of the run it belongs to.
  const fill = (path: string): string => reportPath(role.id, path, ctx.clock(), ids.jobId).replace(/<run>/g, ids.runId);
  const writes = tick.writes.map((write) => ({ path: fill(write.path), shape: write.shape }));
  const reads = tick.reads.map(fill);

  const where = [...base(ctx, role)];
  if (standingInstructions(ctx)) where.push(`${STANDING} ${ctx.company.paths.instructions}`);
  where.push(`- The run this job belongs to: ${ids.runId}; its stage: ${tick.stage}.`);

  const prompt = render(ctx, {
    kind: "Tick",
    id: ids.jobId,
    title: jobTitle(tick.title),
    where,
    task: tick.task,
    reads: reads.length > 0 ? reads : ["- Whatever the task names."],
    notReads: tick.notReads,
    writes,
    rules: [...role.rules, ...tick.rules],
    commands: tick.commands,
    report: writes[0].path,
    asks: /\.md$/i.test(writes[0].path),
    applies: tick.authority === "apply",
  });
  return { prompt, writes: writes.map((write) => write.path) };
}
