// The fake worker of the example (docs/ARCHITECTURE.md, sections 6.22 and 6.14): the stand-in for a
// coding agent, so that the example runs with no model, no key and no network. It does no work: it
// reads a prompt, writes a fixed content to every file the prompt names, and reports.
//
//   --prompt-file {path} [--root {dir}] [--ask {text}]
//       The program of the headless transport `fake-cli` (section 6.12): Foreman starts it once for
//       a job, with the prompt in a file. It writes the files and exits 0. What went wrong goes to
//       stderr, and the exit code is 1.
//
//   --entry {file} --root {dir} --as {name} [--ask {text}]
//       A worker session for the bridge: one turn of the worker procedure of section 6.14. It asks
//       the command line for a job (`worker --as {name}`), writes the files, and reports
//       (`tick done {job} --ok {report}`), each through the command line's own entry file. It prints
//       one JSON line: what the turn did.
//
//   --ask {text}
//       Adds the line `Needs the operator: {text}` to a report in markdown: the line that opens a
//       to-do for the operator (section 6.7).
//
// It is plain Node: it imports nothing of Foreman. Every child is started on Node itself, with no
// shell and no window. The paths a prompt names are relative to the root: they are written under
// `--root`, or under the working folder when no root is given.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

/** The section of a prompt that names the files to write (section 6.6.2). */
const SECTION = "## The exact files to write. No others.";
/** The verdict every file in JSON gets: what the validator of the reviewer asks for (company/modules/desk.ts). */
const VERDICT = {
  verdict: "accept",
  reasons: ["The fake worker of the example judged this text without reading it: it calls no model, so accept is the verdict it always writes."],
};
/** A reason is cut to this many characters by the queue (section 6.2.13): no longer one is given. */
const REASON_CHARS = 500;
/** The options this script knows, each with one value. */
const OPTIONS = ["--prompt-file", "--entry", "--root", "--as", "--ask"];

const USAGE = `Usage:
  fake-worker.ts --prompt-file {path} [--root {dir}] [--ask {text}]
  fake-worker.ts --entry {file} --root {dir} --as {name} [--ask {text}]`;

/** Either the program of the headless transport, or one turn of a session. */
type Given = { promptFile: string; root: string; ask?: string } | { entry: string; root: string; name: string; ask?: string };

interface Ran {
  /** Null when the process was stopped and did not end by itself. */
  code: number | null;
  out: string;
  err: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The arguments, or what is wrong with them. An option that is not known, and one without its value, are refused: a typo must not read as a mode. */
function options(args: string[]): Given | string {
  const values = new Map<string, string>();
  for (let at = 0; at < args.length; at += 2) {
    const name = args[at];
    const value = args[at + 1];
    if (name === undefined || !OPTIONS.includes(name) || value === undefined || value.startsWith("--")) {
      return `"${name ?? ""}" is not an option with a value, or its value is missing: the options are ${OPTIONS.join(", ")}`;
    }
    values.set(name, value);
  }
  const ask = values.get("--ask");
  const entry = values.get("--entry");
  const promptFile = values.get("--prompt-file");
  const root = values.get("--root");
  const name = values.get("--as");
  if (entry !== undefined && promptFile !== undefined) return "--entry and --prompt-file are two modes: give one of them";
  if (promptFile !== undefined) return { promptFile, root: root ?? process.cwd(), ...(ask === undefined ? {} : { ask }) };
  if (entry === undefined) return "give --entry {file} --root {dir} --as {name} for one turn of a session, or --prompt-file {path} as the program of a transport";
  if (root === undefined || name === undefined) return "--entry needs --root {dir} and --as {name}";
  return { entry, root, name, ...(ask === undefined ? {} : { ask }) };
}

// ---- the files ----

/** Every file the prompt names under its section of files to write, the report first (section 6.6.2). */
function filesOf(prompt: string): string[] {
  const lines = prompt.split(/\r?\n/);
  const start = lines.indexOf(SECTION);
  if (start === -1) return [];
  const files: string[] = [];
  for (const line of lines.slice(start + 1)) {
    // The section ends at the next heading: what stands after it names no file.
    if (/^#{1,6} /.test(line)) break;
    if (!line.startsWith("- ")) continue;
    // A path of a prompt holds no colon, which would be a drive or a second stream of a file on Windows: the first one ends the path, and what follows is the shape.
    const colon = line.indexOf(":");
    files.push((colon === -1 ? line.slice(2) : line.slice(2, colon)).trim());
  }
  return files;
}

/** Whether a path is one under a root, as a prompt writes it (section 2.3): relative, forward slashes, no way up, no dot part and no drive. */
function plain(path: string): boolean {
  return path !== "" && !path.includes("\\") && !isAbsolute(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !part.includes(":"));
}

/** The fixed content of a file, by its ending: a verdict in JSON, and a text in markdown with what the validator of the researcher asks for. */
function contentOf(path: string, ask: string | undefined): string {
  if (/\.json$/i.test(path)) return `${JSON.stringify(VERDICT, null, 2)}\n`;
  const lines = [
    "# Written by the fake worker",
    "",
    "## Findings",
    "",
    '- The fake worker of the example wrote this file. It read the prompt and called no model, so it found nothing: this line is here because the validator of the researcher asks for a finding under "## Findings".',
  ];
  if (ask !== undefined) lines.push("", `Needs the operator: ${ask}`);
  return `${lines.join("\n")}\n`;
}

/** Writes every file the prompt names under `root`, and gives them, the report first. Throws when the prompt names no file, or one that is not under the root. */
function write(prompt: string, root: string, ask: string | undefined): string[] {
  const files = filesOf(prompt);
  if (files.length === 0) throw new Error(`the prompt names no file under "${SECTION}"`);
  for (const file of files) {
    if (!plain(file)) throw new Error(`the path "${file}" of the prompt is not a plain path under the root`);
    const target = resolve(root, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contentOf(file, ask), "utf8");
  }
  return files;
}

// ---- one turn of a session ----

/** One command of the command line on Node itself: no shell reads the arguments, and no window opens. The root is the command's, wherever the session was started. */
function command(entry: string, root: string, args: string[]): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args, "--root", root], { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
    const kept = { out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      kept.out += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      kept.err += text;
    });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, out: kept.out, err: kept.err }));
  });
}

/** The one line a command prints (section 6.18): parsed, or undefined when its first line is not a JSON object. */
function lineOf(ran: Ran): Record<string, unknown> | undefined {
  const first = ran.out.split("\n").find((line) => line.trim() !== "");
  if (first === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(first);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** What a command said, when it did not answer as the procedure expects: its exit code, and the first of what it wrote. */
function unspoken(ran: Ran): string {
  const text = [ran.out.trim(), ran.err.trim()].filter((one) => one !== "").join(" ");
  return `the command ended with code ${ran.code ?? "none"} and printed ${text === "" ? "nothing" : JSON.stringify(text.slice(0, REASON_CHARS))}`;
}

/** The one line of a turn, on stdout: a JSON object, as the command line prints its own (section 6.18). */
function out(line: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/** A report that was not accepted: the message names what to fix, and a fake worker can fix nothing. The procedure leaves no job without a report, so the job goes back with the reason. */
async function giveUp(entry: string, root: string, id: string, error: string): Promise<number> {
  const reason = error.slice(0, REASON_CHARS);
  const failed = lineOf(await command(entry, root, ["tick", "done", id, "--fail", reason]));
  out({ ok: false, job: id, error, ...(failed?.ok === true ? {} : { couldNotReport: failed?.error ?? "the fail command did not answer" }) });
  return 1;
}

/** One turn of the worker procedure (section 6.14): ask for a job, do what its prompt says, report. */
async function turn(given: { entry: string; root: string; name: string; ask?: string }): Promise<number> {
  const { entry, root, name, ask } = given;

  // 1. Ask for a job: one call gives one job, or a reason to stop.
  const took = await command(entry, root, ["worker", "--as", name]);
  const step = lineOf(took);
  if (took.code !== 0 || step === undefined) {
    out({ ok: false, error: `the worker command did not answer as the procedure expects: ${unspoken(took)}` });
    return 1;
  }
  if (step.ok !== true) {
    out({ ok: false, error: String(step.error ?? "the worker command refused") });
    return 1;
  }
  if (step.stop === true) {
    out({ ok: true, stop: true, reason: step.reason });
    return 0;
  }
  const job = step.job;
  if (!isRecord(job) || typeof job.id !== "string" || typeof job.prompt !== "string") {
    out({ ok: false, error: "the worker command gave a job without an id or without a prompt" });
    return 1;
  }
  const id = job.id;

  // 2. Do only what the prompt says. What cannot be done is reported at once, with the reason.
  let files: string[];
  try {
    files = write(job.prompt, root, ask);
  } catch (error) {
    return giveUp(entry, root, id, said(error));
  }

  // 3. Report with the report: the first file the prompt names.
  const done = await command(entry, root, ["tick", "done", id, "--ok", files[0]]);
  const reported = lineOf(done);
  if (done.code === 0 && reported?.ok === true) {
    out({ ok: true, job: id, wrote: files, result: (isRecord(reported.job) ? reported.job.result : null) ?? null });
    return 0;
  }
  return giveUp(entry, root, id, String(reported?.error ?? `the report command did not answer as the procedure expects: ${unspoken(done)}`));
}

async function main(): Promise<number> {
  const given = options(process.argv.slice(2));
  if (typeof given === "string") {
    process.stderr.write(`the fake worker: ${given}\n\n${USAGE}\n`);
    return 2;
  }
  if ("promptFile" in given) {
    // The transport reports for this program (section 6.12): what it has to say is in the files it writes, and nothing is printed.
    try {
      write(readFileSync(given.promptFile, "utf8"), given.root, given.ask);
      return 0;
    } catch (error) {
      process.stderr.write(`the fake worker: ${said(error)}\n`);
      return 1;
    }
  }
  return turn(given);
}

process.exitCode = await main();
