// The stand-in for an agent that the tests of every area start (helpers/fake-worker.ts): it writes
// the file a prompt names, says so in its log, exits as told, and writes nothing outside the root.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FAKE_WORKER, makeTempDir, removeDir, runNode } from "./helpers/world.ts";

const SECTION = "## The exact files to write. No others.";
const REPORT = "company/reports/researcher/2026-01-15-j-1.md";

/** A prompt in the shape of §6.6, with its files to write after a section that has lines that begin the same. */
function prompt(files: string[], lineBreak = "\n", shape = true): string {
  return [
    "# Task j-1: Write today's report",
    "",
    "One bounded piece of work for Desk. Do only this, change nothing else, then report.",
    "- Repository root. Run every command from there: <root>",
    "",
    "## The task",
    "- Read the sources and write the report.",
    "",
    "## What not to read",
    "- company/state: the ledger is the kernel's.",
    "",
    SECTION,
    ...files.map((file) => (shape ? `- ${file}: The shape of the file` : `- ${file}`)),
    "",
    "## Rules",
    "- Never give a number without its source.",
    "",
    "## How to report",
    '1. foreman tick done j-1 --ok company/reports/researcher/2026-01-15-j-1.md checks every file above before the job is accepted.',
    '2. If the work cannot be finished: foreman tick done j-1 --fail "the reason, in one line".',
    "",
  ].join(lineBreak);
}

/** Starts the fake worker on a prompt, as a headless transport does: with the root as its working folder. */
function worker(root: string, text: string, options: { env?: Record<string, string>; extra?: string[]; log?: boolean } = {}): Promise<{ code: number | null; out: string; err: string }> {
  const promptFile = join(root, "prompts", "j-1-1.txt");
  mkdirSync(join(root, "prompts"), { recursive: true });
  writeFileSync(promptFile, text);
  const args = [FAKE_WORKER, "--prompt-file", promptFile];
  if (options.log !== false) args.push("--log", join(root, "fake-worker.log"));
  return runNode([...args, ...(options.extra ?? [])], { cwd: root, env: options.env });
}

/** The lines the fake worker wrote to its log. */
function logOf(root: string): Record<string, unknown>[] {
  return readFileSync(join(root, "fake-worker.log"), "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>);
}

test("39. the fake worker program: with a prompt file it writes the file the prompt names, writes its line to the log and exits 0", async (t) => {
  const root = makeTempDir("foreman-fake-worker-");
  t.after(() => removeDir(root));
  const answer = await worker(root, prompt([REPORT, "company/runs/j-1/notes.json"]));
  assert.equal(answer.code, 0, `it exited with 0, and said on stderr: ${answer.err}`);
  assert.equal(answer.out, "", "it prints nothing: its line goes to the log");
  const written = readFileSync(join(root, REPORT), "utf8");
  assert.ok(written.startsWith("# Report of the fake worker"), "a fixed text, and not an empty file");
  assert.match(written, /## Findings/);
  assert.equal(existsSync(join(root, "company", "runs", "j-1", "notes.json")), false, "the first file the prompt names, and no other");
  assert.deepEqual(logOf(root), [{ ok: true, promptFile: join(root, "prompts", "j-1-1.txt"), file: REPORT, wrote: join(root, REPORT), exit: 0 }], "one line: what it was asked and what it wrote");

  // A prompt of Windows, and a line that gives no shape after the path.
  const crlf = await worker(root, prompt(["company/reports/plain.md"], "\r\n", false));
  assert.equal(crlf.code, 0);
  assert.equal(existsSync(join(root, "company", "reports", "plain.md")), true, "a file that is not there yet, in a folder that is not there yet");
  assert.equal(logOf(root).at(-1)?.file, "company/reports/plain.md");
});

test("FAKE_WORKER_EXIT gives the code the fake worker exits with", async (t) => {
  const root = makeTempDir("foreman-fake-exit-");
  t.after(() => removeDir(root));
  const answer = await worker(root, prompt([REPORT]), { env: { FAKE_WORKER_EXIT: "3" } });
  assert.equal(answer.code, 3);
  assert.equal(existsSync(join(root, REPORT)), true, "it did its work first, and ended with the code given");
  assert.equal(logOf(root)[0]?.exit, 3);
});

test("--sleep makes the fake worker wait before it writes", async (t) => {
  const root = makeTempDir("foreman-fake-sleep-");
  t.after(() => removeDir(root));
  const started = performance.now();
  const answer = await worker(root, prompt([REPORT]), { extra: ["--sleep", "400"] });
  const elapsed = performance.now() - started;
  assert.equal(answer.code, 0);
  assert.ok(elapsed >= 400, `it waited the 400 ms asked for, and took ${Math.round(elapsed)} ms in all`);
  assert.equal(existsSync(join(root, REPORT)), true);
});

test("a prompt that names no file, or one outside the root, is refused by the fake worker, and nothing is written", async (t) => {
  const root = makeTempDir("foreman-fake-refused-");
  t.after(() => removeDir(root));
  const none = ["# A prompt", "", "## The task", "", "- Do something.", ""].join("\n");
  const noFile = await worker(root, none);
  assert.equal(noFile.code, 1);
  assert.match(String(logOf(root)[0]?.error), new RegExp(`^the prompt names no file under "${SECTION}"$`));

  // A prompt never names an absolute path: on Windows the first colon of one is the drive's own.
  for (const outside of ["../outside.md", "company/../../outside.md", "company\\by-a-backslash.md"]) {
    const answer = await worker(root, prompt([outside]));
    assert.equal(answer.code, 1, outside);
    assert.match(String(logOf(root).at(-1)?.error), /^the path ".*" of the prompt is not relative to the root$/);
  }
  assert.equal(existsSync(join(root, "outside.md")), false);
  assert.equal(existsSync(join(root, "..", "outside.md")), false, "nothing was written outside the root");
});

test("the fake worker needs a prompt file, and logs nothing without a log", async (t) => {
  const root = makeTempDir("foreman-fake-args-");
  t.after(() => removeDir(root));
  const noPrompt = await runNode([FAKE_WORKER], { cwd: root });
  assert.equal(noPrompt.code, 2);
  assert.match(noPrompt.err, /needs --prompt-file/);
  const noLog = await worker(root, prompt([REPORT]), { log: false });
  assert.equal(noLog.code, 0);
  assert.equal(existsSync(join(root, REPORT)), true);
  assert.equal(existsSync(join(root, "fake-worker.log")), false, "nothing is logged without --log");
  // It is plain Node: it starts no child and opens no connection.
  assert.doesNotMatch(readFileSync(FAKE_WORKER, "utf8"), /node:(child_process|http|https|net|dgram|worker_threads)/);
});
