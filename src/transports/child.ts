// The child of a headless transport as node:child_process starts it: from an array of arguments, with
// no shell between (a shell would read the arguments as its own), with no window, its input at its
// end so that no program waits for a person, and stopped by its handle, never by its name.
//
// What a child writes is kept in part only: its last lines, for the message of a failure (§6.12). A
// program may write more than anybody reads, and a line that never ends, so nothing is kept whole.
import { spawn } from "node:child_process";
import type { SpawnOptions, SpawnedChild } from "./types.ts";

/** How many lines of a child are kept (§6.12). */
export const TAIL_LINES = 20;
/** The most one kept line holds. */
const LINE_CHARS = 1000;
/**
 * After a child has exited, how long what it still wrote is waited for. A grandchild that kept the
 * pipes of its parent open would hold the end of the output for as long as it lives, and a transport
 * that waits for it never stops.
 */
const EXIT_GRACE_MS = 1000;

/** The last lines something wrote: the newest `most` of them, and none longer than `lineChars`. */
export class Tail {
  private readonly kept: string[] = [];
  /** The line being written: what came of it since the last break. Empty when none is. */
  private line = "";
  /** Whether anything was written at all: a text begins with no line, so its first break ends none. */
  private began = false;
  /** The line being written went over its cap: its beginning is kept, and what comes of it now is let go. */
  private cut = false;
  private readonly most: number;
  private readonly lineChars: number;

  constructor(most: number = TAIL_LINES, lineChars: number = LINE_CHARS) {
    this.most = most;
    this.lineChars = lineChars;
  }

  /** What was written, as it came: in pieces of any size, with a break or a return in the middle of none of them lost. */
  add(text: string): void {
    const parts = text.split("\n");
    for (let index = 0; index < parts.length; index += 1) {
      if (index > 0) this.endOfLine();
      const part = parts[index] ?? "";
      if (part !== "") this.extend(part);
    }
    this.began ||= text !== "";
  }

  /** The end of the line being written: it is kept, empty or not, and the oldest goes when there is no room. */
  private endOfLine(): void {
    if (this.line !== "" || this.began) {
      // A line of Windows ends with a return before the line break.
      this.kept.push(this.line.replace(/\r$/, ""));
      if (this.kept.length > this.most) this.kept.shift();
    }
    this.line = "";
    this.cut = false;
  }

  private extend(part: string): void {
    if (this.cut) return;
    this.line = `${this.line}${part}`;
    if (this.line.length > this.lineChars) {
      this.line = `${this.line.slice(0, this.lineChars)}…`;
      this.cut = true;
    }
  }

  /** What is kept, the oldest first. The last is the line still being written, once it has a character. */
  lines(): string[] {
    if (this.line === "") return [...this.kept];
    return [...this.kept.slice(this.kept.length - this.most + 1), this.line];
  }

  text(): string {
    return this.lines().join("\n");
  }
}

/**
 * Starts a program as Foreman starts every child, and keeps what it writes in `tail`.
 *
 * `exited` tells how the child ended: with its code, which is null when it was stopped. A program
 * that could not be started rejects it with the error of the system, which names the program.
 */
export function spawnChild(file: string, args: string[], options: SpawnOptions, tail: Tail): SpawnedChild {
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    // Nothing is read from a worker program: what it has to say is in the files it writes.
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: options.windowsHide,
    shell: options.shell,
  });
  child.stdout.setEncoding("utf8").on("data", (text: string) => tail.add(text));
  child.stderr.setEncoding("utf8").on("data", (text: string) => tail.add(text));

  let settle: { resolve(exit: { code: number | null }): void; reject(error: Error): void };
  const exited = new Promise<{ code: number | null }>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let ended = false;
  let running = false;
  let grace: NodeJS.Timeout | undefined;
  const finish = (code: number | null): void => {
    if (ended) return;
    ended = true;
    clearTimeout(grace);
    settle.resolve({ code });
  };

  child.once("spawn", () => {
    running = true;
  });
  // A listener for as long as the child is: an error nobody listens to would end the process.
  child.on("error", (error: Error) => {
    // A program that could not be started is said at once. An error after it runs is that of a stop which could not reach it: its exit is waited for as before (§6.12, step 6).
    if (!ended && !running) {
      ended = true;
      clearTimeout(grace);
      settle.reject(error);
    }
  });
  child.once("exit", (code: number | null) => {
    grace = setTimeout(() => {
      // The child is gone and its pipes are still open: they are let go, or they would be waited in for ever.
      child.stdout.destroy();
      child.stderr.destroy();
      finish(code);
    }, EXIT_GRACE_MS);
  });
  child.once("close", (code: number | null) => finish(code));

  return {
    pid: child.pid ?? null,
    exited,
    kill: () => child.kill(),
  };
}
