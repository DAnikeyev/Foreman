// The worker procedure (§6.14): test 26 of section 7.7, and what makes the text of a company its own.
// The procedure lives in the company folder: a session is started with the text of one command, and
// nothing of it is typed into a scheduler.
import assert from "node:assert/strict";
import { sep } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { automationPrompt, DEFAULT_AUTOMATION_PROMPT } from "../../src/transports/index.ts";
import { configError } from "../core/helpers/check.ts";
import { makeWorld } from "../core/helpers/world.ts";
import type { World, WorldOptions } from "../core/helpers/world.ts";

const FILE = "company/config/automation.md";
/** What `{{worker}}` is when no name was given. */
const NO_WORKER = "<your worker name>";
const PLACEHOLDERS = "the placeholders are {{worker}}, {{company}}, {{root}}, {{workerCommand}}, {{cli}}";

/** The text of §6.14 for a company named "Test desk" whose command line is started with `foreman`, as the kernel gives it when the file is not there. */
const OF_TEST_DESK = `# Worker procedure for Test desk

You are one worker of Test desk. Follow these steps exactly, and no others.

1. Run: foreman worker --as ${NO_WORKER}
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

function company(t: TestContext, options?: WorldOptions): World {
  const made = makeWorld({ ...options, company: { name: "Test desk", ...options?.company } });
  t.after(() => made.close());
  return made;
}

test("26. no file gives the text of §6.14, with the company and the worker command of the company filled", (t) => {
  const w = company(t);
  const text = automationPrompt(w.ctx);
  assert.equal(text, OF_TEST_DESK);
  assert.equal(text.includes("{{"), false, "no placeholder is left in what a session is given");
  // The constant is the same text with its two placeholders as they are: nothing of a company is in the kernel.
  const unfilled = text.replaceAll("Test desk", "{{company}}").replace(`foreman worker --as ${NO_WORKER}`, "{{workerCommand}}");
  assert.equal(DEFAULT_AUTOMATION_PROMPT, unfilled);
  assert.equal(DEFAULT_AUTOMATION_PROMPT.includes("Test desk"), false);
  // It ends with its last line: the procedure of a company is given as it is, and a line break is added to none.
  assert.equal(text.endsWith("\n"), false);
  assert.equal(text.split("\n").length, 17);
  // Every command string comes from the company file: what the file says the command line is started with is what the procedure shows.
  const named = company(t, { company: { cli: "node tools/foreman.ts" } });
  assert.match(automationPrompt(named.ctx), /^1\. Run: node tools\/foreman\.ts worker --as <your worker name>$/m);
});

test("26. a file gives its text: as it is, with its line breaks and all", (t) => {
  const w = company(t);
  w.write(FILE, `Sit down. Breathe.\r\nThen run {{workerCommand}}.\r\n`);
  assert.equal(automationPrompt(w.ctx), `Sit down. Breathe.\r\nThen run foreman worker --as ${NO_WORKER}.\r\n`);
});

test("26. {{worker}}, {{company}}, {{root}}, {{workerCommand}} and {{cli}} are filled from the company, and --as names the worker", (t) => {
  const w = company(t, {
    company: { cli: "node tools/foreman.ts", commands: { worker: "{cli} sit --as {worker}" } },
    files: { [FILE]: "Worker: {{worker}}\nCompany: {{company}}\nRoot: {{root}}\nCommand: {{workerCommand}}\nCli: {{cli}}\nTwice: {{worker}} and {{cli}}\n" },
  });
  // A prompt writes the root with forward slashes, on every system (§2.3).
  const root = w.ctx.root.split(sep).join("/");
  const filled = (name: string): string =>
    `Worker: ${name}\nCompany: Test desk\nRoot: ${root}\nCommand: node tools/foreman.ts sit --as ${name}\nCli: node tools/foreman.ts\nTwice: ${name} and node tools/foreman.ts\n`;
  assert.equal(automationPrompt(w.ctx), filled(NO_WORKER));
  assert.equal(automationPrompt(w.ctx, "ann"), filled("ann"));
  assert.equal(automationPrompt(w.ctx, "  ann  "), filled("ann"), "a name is kept as the queue keeps it: trimmed");
  // A name that says nothing is no name.
  assert.equal(automationPrompt(w.ctx, ""), filled(NO_WORKER));
  assert.equal(automationPrompt(w.ctx, "   "), filled(NO_WORKER));
});

test("26. another {{word}} is refused, with the file and the placeholders there are", (t) => {
  const w = company(t);
  const refused = (text: string, word: string): void => {
    w.write(FILE, text);
    configError(() => automationPrompt(w.ctx), `${FILE}: ${word} is not a placeholder: ${PLACEHOLDERS}`);
  };
  // The first that is wrong is the one said.
  refused("Take {{job}}.", "{{job}}");
  refused("All good until the last {{line}}.", "{{line}}");
  // A word between double braces that is no placeholder is said, however it is written.
  refused("Take {{ worker }}.", "{{ worker }}");
  refused("You are {{Worker}}.", "{{Worker}}");
  refused("Attempt {{1}}.", "{{1}}");
  refused("The file {{company.json}} names it.", "{{company.json}}");
});

test("a single brace is a character of the text, and a value is put as it is written", (t) => {
  // A dollar in a value is no pattern of its own to a replacement: the name of the company is shown as it is.
  const w = company(t, {
    company: { name: "Desk $& $1 $$ of test" },
    files: { [FILE]: 'JSON {"a":{"b":1}}, {worker}, { root } and {{{worker}}} stay.\nCompany: {{company}}.' },
  });
  assert.equal(automationPrompt(w.ctx), `JSON {"a":{"b":1}}, {worker}, { root } and {${NO_WORKER}} stay.\nCompany: Desk $& $1 $$ of test.`);
  // A brace that never closes is kept, and a placeholder after it is filled.
  w.write(FILE, "{{worker {{company}} }} {{\n{{cli}}");
  assert.equal(automationPrompt(w.ctx), "{{worker Desk $& $1 $$ of test }} {{\nforeman");
});

test("the file is read where paths.automation says, at every ask; a byte order mark is no part of it, and no file is the kernel's text", (t) => {
  const w = company(t, {
    company: { paths: { automation: "company/procedure.md" } },
    files: { [FILE]: "The file at the place of the default: {{worker}}" },
  });
  // The default place is not looked at any more.
  assert.equal(automationPrompt(w.ctx), OF_TEST_DESK);
  // An editor of Windows saves a byte order mark before the text: it names the encoding and is no part of a procedure.
  w.write("company/procedure.md", `\uFEFFFrom the company: {{company}}, {{cli}}.\n`);
  assert.equal(automationPrompt(w.ctx), "From the company: Test desk, foreman.\n");
  // A change reaches the next ask at once (§6.5.1).
  w.write("company/procedure.md", "Changed by hand: {{company}}.");
  assert.equal(automationPrompt(w.ctx), "Changed by hand: Test desk.");
  w.write("company/procedure.md", "{{worker}}");
  assert.equal(automationPrompt(w.ctx, "ben"), "ben");
});
