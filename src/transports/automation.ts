// The worker procedure (§6.14): the text a worker session is started with. It lives in the company
// folder, under the root and so in the repository, and is versioned with the company: an automation
// that starts a session gets it from there with one command, and no procedure is typed into a
// scheduler. A company without the file has the text of the kernel.
import { readFileSync, statSync } from "node:fs";
import { sep } from "node:path";
import { ConfigError, fillCommand } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";

/** The text of §6.14, for a company without the file. */
export const DEFAULT_AUTOMATION_PROMPT: string = `# Worker procedure for {{company}}

You are one worker of {{company}}. Follow these steps exactly, and no others.

1. Run: {{workerCommand}}
2. It prints one JSON line.
   - If it says "stop": true, stop here and say the reason. Do not look for more work.
   - Otherwise it holds a job: its id and its whole prompt.
3. Do only what the job's prompt says. Change nothing else.
4. Report exactly as the prompt's "How to report" section says.
5. If the report command prints an error, fix what it names and report again. Never leave a job without a report.
6. Go back to step 1.

Rules:
- One job at a time: finish and report a job before you ask for the next.
- Never take a job other than from step 1.
- If the work cannot be finished, report with the fail command and say why. Never invent a report.`;

/** Where the command strings live, as a message names it: no command string is written in the kernel. */
const COMPANY_FILE = "company/config/company.json";
/** What stands between double braces: a placeholder, or a word nobody fills. A single brace is a character of the text. */
const BRACED = /\{\{([^{}]+)\}\}/g;
/** The placeholders of the file, in the order every message lists them. */
const PLACEHOLDERS = "{{worker}}, {{company}}, {{root}}, {{workerCommand}}, {{cli}}";
/** What `{{worker}}` is when no name was given: the same words the command strings use. */
const NO_WORKER = "<your worker name>";

/** Throws ConfigError. */
export function automationPrompt(ctx: Ctx, worker?: string): string {
  const file = ctx.company.paths.automation;
  // A name that says nothing is no name: the procedure then tells the session to use the words a prompt uses.
  const name = typeof worker === "string" && worker.trim() !== "" ? worker.trim() : undefined;
  const values = new Map<string, string>([
    ["worker", name ?? NO_WORKER],
    ["company", ctx.company.name],
    // A prompt writes every path with forward slashes (§2.3), and the root is the first of them.
    ["root", ctx.root.split(sep).join("/")],
    ["workerCommand", fillCommand(ctx.company.commands.worker, { cli: ctx.company.cli, worker: name }, `${COMPANY_FILE}: commands.worker`)],
    ["cli", ctx.company.cli],
  ]);
  return textOf(ctx).replace(BRACED, (whole: string, word: string): string => {
    const value = values.get(word);
    if (value === undefined) throw new ConfigError(`${file}: ${whole} is not a placeholder: the placeholders are ${PLACEHOLDERS}`);
    return value;
  });
}

/** The file of the company as it is, or the text of the kernel when the file is not there (§6.14). Throws ConfigError. */
function textOf(ctx: Ctx): string {
  const file = ctx.paths.automation;
  let there: boolean;
  try {
    there = statSync(file).isFile();
  } catch {
    there = false;
  }
  if (!there) return DEFAULT_AUTOMATION_PROMPT;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${ctx.company.paths.automation}: the file cannot be read (${said}): check that this user may read it`);
  }
  // An editor of Windows saves a byte order mark before the text. It names the encoding and is no part of a procedure.
  return text.replace(/^\uFEFF/, "");
}
