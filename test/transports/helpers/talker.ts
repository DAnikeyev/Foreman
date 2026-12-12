// The program of a headless transport in the tests that start a real child. It is no worker: it says
// where it was started and what it was given, writes lines, and ends as its environment tells it. It
// calls no model, needs no network and opens no window.
//
//   --log {path}              where its one JSON line goes: its working folder, two variables of its
//                             environment, its pid and its arguments
//   TALK_LINES {n}            how many lines it writes; 3 unless given
//   TALK_STREAM out|err       the one stream all lines go to; unless given, they go to stdout and to
//                             stderr by turns, as a program that talks on both does
//   TALK_LINE_CHARS {n}       each line is made this long, with dots
//   TALK_CRLF                 each line ends with a return before its break, as a program of Windows
//                             writes
//   TALK_PIECES               five pieces, a moment apart, instead of the lines: "line 1" with a return
//                             apart from its break, an empty line, "line 3", an empty line, and "line 5"
//                             with no break
//   TALK_EXIT {code}          the code it ends with; 0 unless given
//   TALK_LONG {n}             one line of {n} characters is written first
//   TALK_FOREVER {ms}         it stays until it is stopped, and no longer than this: 60000 unless given
//   TALK_LEAVE_CHILD {ms}     it starts a grandchild that keeps its output open for {ms}, and ends at once
//   TALK_WITH_CHILD {ms}      it starts a grandchild that stays {ms} and goes on itself: as a program
//                             that works through helpers does, until it is stopped
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The value of `--name` among its arguments. */
function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** What the environment says, as a whole number; `fallback` when it says nothing. */
function said(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? NaN);
  return Number.isInteger(value) ? value : fallback;
}

async function main(): Promise<number> {
  const log = argument("--log");
  const say = (line: Record<string, unknown>): void => {
    if (log === undefined) return;
    mkdirSync(dirname(log), { recursive: true });
    appendFileSync(log, `${JSON.stringify(line)}\n`);
  };
  say({
    cwd: process.cwd(),
    given: process.env.FOREMAN_TEST_VALUE ?? null,
    fromDeps: process.env.FOREMAN_TEST_FROM_DEPS ?? null,
    pid: process.pid,
    args: process.argv.slice(2),
  });

  const leaveChild = process.env.TALK_LEAVE_CHILD;
  const withChild = process.env.TALK_WITH_CHILD;
  if (leaveChild !== undefined || withChild !== undefined) {
    // The grandchild inherits what this process writes to: once this one is gone, the pipes stay open in its hands.
    // Of the leave-child test it is detached: on Windows a child that shares the console of its parent goes when the parent does.
    // Of the with-child test it stays where there are groups, in the group of its parent, as a helper of a program does; on
    // Windows it is detached, so that only the tree of the program can find it.
    const detached = withChild === undefined || process.platform === "win32";
    const child: ChildProcess = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "grandchild.ts"), leaveChild ?? withChild ?? "3000"], {
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
      shell: false,
      detached,
    });
    say({ grandchild: child.pid });
    // Ended at once, as a launcher that hands its work on does: what it started goes on without it.
    if (withChild === undefined) process.exit(said("TALK_EXIT", 4));
  }

  const long = said("TALK_LONG", 0);
  if (long > 0) process.stdout.write(`${"x".repeat(long)}\n`);
  if (process.env.TALK_PIECES !== undefined) {
    // In pieces, a moment apart, as a pipe may deliver what a program wrote at once: a return apart from its break, empty lines, and a last line that has no break.
    for (const piece of ["line 1\r", "\n\n", "line 3\n", "\n", "line 5"]) {
      process.stdout.write(piece);
      await new Promise((done) => setTimeout(done, 10));
    }
  } else {
    const width = said("TALK_LINE_CHARS", 0);
    const stream = process.env.TALK_STREAM;
    const lines = said("TALK_LINES", 3);
    const end = process.env.TALK_CRLF === undefined ? "\n" : "\r\n";
    for (let line = 1; line <= lines; line += 1) {
      const to = stream === "out" ? process.stdout : stream === "err" ? process.stderr : line % 2 === 1 ? process.stdout : process.stderr;
      to.write(`${`line ${line}`.padEnd(width, ".")}${end}`);
    }
  }

  const forever = process.env.TALK_FOREVER;
  if (forever !== undefined) {
    // It stays until something stops it, and goes by itself after a while: a child nobody stops must not outlive its test.
    setInterval(() => undefined, 1000);
    setTimeout(() => process.exit(0), said("TALK_FOREVER", 60_000));
    await new Promise<never>(() => undefined);
  }
  return said("TALK_EXIT", 0);
}

process.exitCode = await main();
