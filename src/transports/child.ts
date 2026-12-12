// The child of a headless transport as node:child_process starts it: from an array of arguments, with
// no shell between (a shell would read the arguments as its own), with no window, its input at its
// end so that no program waits for a person, and stopped by its pid, never by its name — with
// everything it started of its own.
//
// What a child writes is kept in part only: its last lines, for the message of a failure (§6.12). A
// program may write more than anybody reads, and a line that never ends, so nothing is kept whole.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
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
/**
 * After a stop asked a child and what it started to end, how long they are given before they are
 * killed where a kill is a signal: a program may put away what it started of its own first.
 */
const KILL_GRACE_MS = 2000;

/**
 * What a stop left behind: what the child started and that outlived it. It is ended by the kill of
 * the stop, and the end of the child waits for that — so a server which stops, and whose process
 * ends when nothing is left to wait for, does not go before the kill.
 */
type LeftBehind = Promise<void>;

/**
 * Stops `child` with everything it started (§6.12), by its pid and never by its name. Says whether
 * a stop was asked. What the stop leaves behind, when it does, is given to `keep`.
 *
 * Where there are process groups, the child leads one of its own, made for it at its start: a term
 * goes to the group, and a kill to what is left of it `KILL_GRACE_MS` later; the end of the child
 * waits for that kill. On Windows there are no groups: the tree of the child is ended by the
 * system's own program, started with no shell, which goes on whatever becomes of this process, and
 * finds the tree through the parent each process names — so one whose parent ended before is not
 * found.
 *
 * A stop is asked of a child this process has not seen exit. Between that and the signal there is
 * an instant in which the system may give the number to another process: that is the one risk of a
 * stop by a number, and nothing more is stopped under it once the exit is seen.
 */
function stopTree(child: ChildProcess, keep: (left: LeftBehind) => void): boolean {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return false;
  if (process.platform === "win32") {
    // `/T` ends the process and every one it started; `/F` ends them at once.
    const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, shell: false, stdio: "ignore" });
    // A program of the system that neither ends nor fails — held by something else — must not keep a stop waiting for ever: past KILL_GRACE_MS the child is ended by its handle, as it was before.
    const patience = setTimeout(() => child.kill(), KILL_GRACE_MS);
    // A listener for as long as it is: an error nobody listens to would end the process. Where that program is not there, the child is ended by its handle, as it was before.
    killer.once("error", () => {
      clearTimeout(patience);
      child.kill();
    });
    // It ran and could not end the tree: the child is ended by its handle.
    killer.once("exit", (code) => {
      clearTimeout(patience);
      if (code !== 0 && child.exitCode === null && child.signalCode === null) child.kill();
    });
    return true;
  }
  // Signal 0 asks whether anything is left of the group; it stops nothing.
  const group = (signal: NodeJS.Signals | 0): boolean => {
    try {
      process.kill(-pid, signal);
      return true;
    } catch {
      return false;
    }
  };
  // No group under that number: the child left the one made for it, and is ended by its handle.
  if (!group("SIGTERM")) child.kill("SIGTERM");
  let sent: () => void = () => undefined;
  const killed = new Promise<void>((resolve) => {
    sent = resolve;
  });
  // The kill is timed from the term, so that it reaches a child too that lets the term pass.
  const force = setTimeout(() => {
    void group("SIGKILL");
    sent();
  }, KILL_GRACE_MS);
  child.once("exit", () => {
    if (group(0)) keep(killed);
    else clearTimeout(force);
  });
  return true;
}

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
 * that could not be started rejects it with the error of the system, which names the program. A
 * child that was stopped, and left behind what it started, has not ended while that lives (§6.12).
 */
export function spawnChild(file: string, args: string[], options: SpawnOptions, tail: Tail): SpawnedChild {
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    // Nothing is read from a worker program: what it has to say is in the files it writes.
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: options.windowsHide,
    shell: options.shell,
    // A group of its own where there are groups, led by the child: a stop then reaches what it started of its own (§6.12).
    detached: process.platform !== "win32",
  });
  child.stdout.setEncoding("utf8").on("data", (text: string) => tail.add(text));
  child.stderr.setEncoding("utf8").on("data", (text: string) => tail.add(text));

  let settle: { resolve(exit: { code: number | null }): void; reject(error: Error): void };
  const exited = new Promise<{ code: number | null }>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let ended = false;
  let ending = false;
  let running = false;
  let stopped = false;
  /** What a stop left behind, when it did (§6.12): the end waits for its kill. */
  let leftBehind: LeftBehind | undefined;
  let grace: NodeJS.Timeout | undefined;
  const end = (code: number | null): void => {
    ended = true;
    clearTimeout(grace);
    // A stopped child has no code to keep: the system gives one where another is killed by a signal.
    settle.resolve({ code: stopped ? null : code });
  };
  const finish = (code: number | null): void => {
    if (ended || ending) return;
    // What a stop left behind is ended by its kill, and the end waits for that: the process which waits for the end — a server that stops — is there to see the kill.
    if (leftBehind !== undefined) {
      ending = true;
      void leftBehind.then(() => end(code));
      return;
    }
    end(code);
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
    kill: () => {
      if (stopTree(child, (left) => void (leftBehind = left))) stopped = true;
    },
  };
}
