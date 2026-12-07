// The stand-in for an agent, in the tests of every area that starts one. It does no work: it reads the
// prompt, writes the first file the prompt says to write, says so in its log, and exits. It calls no
// model, needs no network and opens no window.
//
//   --prompt-file {path}   the prompt, as a headless transport writes it
//   --log {path}           where its one JSON line goes; nothing is logged without it
//   --sleep {ms}           to wait first, as a slow worker would
//   FAKE_WORKER_EXIT       the code to exit with; 0 unless the variable is there
//
// The paths of a prompt are relative to the root, and it writes them under its working folder: a test
// starts it with the root as that folder.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

const SECTION = "## The exact files to write. No others.";
const TEXT = `# Report of the fake worker

## Findings

The fake worker of the tests wrote this file. It read the prompt, found the first file to write under "${SECTION}", and wrote it. It did no work and called no model.
`;

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** The first path the prompt names under its section of files to write. */
function firstFile(prompt: string): string | undefined {
  const lines = prompt.split(/\r?\n/);
  const start = lines.indexOf(SECTION);
  const line = start === -1 ? undefined : lines.slice(start + 1).find((one) => one.startsWith("- "));
  if (line === undefined) return undefined;
  // The path ends at its first colon: what follows is the shape of the file.
  const colon = line.indexOf(":");
  return line.slice(2, colon === -1 ? undefined : colon).trim();
}

async function main(): Promise<number> {
  const promptFile = argument("--prompt-file");
  if (promptFile === undefined) {
    process.stderr.write("the fake worker needs --prompt-file {path}\n");
    return 2;
  }
  const log = argument("--log");
  const exit = Number(process.env.FAKE_WORKER_EXIT ?? 0);
  const say = (line: Record<string, unknown>): void => {
    if (log === undefined) return;
    mkdirSync(dirname(log), { recursive: true });
    appendFileSync(log, `${JSON.stringify(line)}\n`);
  };
  const fail = (error: string): number => {
    say({ ok: false, promptFile, error });
    return 1;
  };

  const file = firstFile(readFileSync(promptFile, "utf8"));
  if (file === undefined || file === "") return fail(`the prompt names no file under "${SECTION}"`);
  // It writes under its working folder and nowhere else: a prompt path is relative to the root.
  const parts = file.split("/");
  if (isAbsolute(file) || file.includes("\\") || parts.includes("..")) return fail(`the path "${file}" of the prompt is not relative to the root`);

  const sleep = Number(argument("--sleep") ?? 0);
  if (sleep > 0) await new Promise((resolve) => setTimeout(resolve, sleep));
  const wrote = resolve(process.cwd(), ...parts);
  mkdirSync(dirname(wrote), { recursive: true });
  writeFileSync(wrote, TEXT);
  say({ ok: true, promptFile, file, wrote, exit });
  return exit;
}

process.exitCode = await main();
