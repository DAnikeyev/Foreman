// Processes of the machine for the tests of the composition root (§6.21; test 14 of §7.13): the command
// line's `serve`, and a program of a test that answers like a server. Each is started on Node itself, with
// no window and no shell, and what it printed is kept. It belongs to the rig of the test, which stops it
// by its handle before the folder goes, whatever became of the test: Windows removes no folder a process
// still has a file in, and a server that outlived its test would hold the suite for ever.
//
// The command line prints one JSON line when its server listens. The wait for it is by the clock of the
// machine: a process of Node that loads the kernel takes a moment, and no clock of a test moves it.

import { spawn } from "node:child_process";
import { until } from "../../core/helpers/world.ts";
import type { Rig } from "./rig.ts";
import { ENTRY } from "./rig.ts";

/** How long a test waits for the first line of a server: past it something is wrong, and the test says so. */
export const PATIENCE = 30_000;
/** The most a test waits for a process to end once its kill was sent. */
const STOP_LIMIT_MS = 5000;
/**
 * The signal no process answers. A plain kill is a term where the system has signals, and a server of
 * Foreman answers a term as it answers `POST /api/stop`: a test that ends a process ends it, whatever
 * state it is in. On Windows every signal ends the process the same way.
 */
const KILL: NodeJS.Signals = "SIGKILL";

/** Whether a process of the machine runs under `pid`. Asked with signal 0, which stops nothing. No pid is no process. */
export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends a process by its pid, never by a name, and waits until it is gone. One that is gone already is left as it is. */
export async function endProcess(pid: number): Promise<void> {
  if (!alive(pid)) return;
  try {
    process.kill(pid, KILL);
  } catch {
    // It went between the two questions.
  }
  await until(() => !alive(pid), `the process ${pid} to be gone`, PATIENCE);
}

/**
 * What a process said on stderr that is its own. Node itself warns there of a feature it still calls
 * experimental in some of its versions (`node:sqlite`), and not on every system: that is no word of the process.
 */
export function ownLines(err: string): string[] {
  return err.split("\n").filter((line) => line.trim() !== "" && !/^\(node:\d+\) \w+Warning: |^\(Use `node --trace-warnings/.test(line));
}

/** What a server writes of itself in `server.json` (§6.21), as a process of the machine wrote it. */
export interface ServerFile {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  root: string;
  version: string;
}

/** `server.json` of the company of the rig. */
export function serverFileOf(r: Rig): ServerFile {
  return JSON.parse(r.read("company/state/server.json")) as ServerFile;
}

interface ProcessResult {
  /** The code the process ended with. Null when it was stopped, and did not end by itself. */
  code: number | null;
  out: string;
  err: string;
}

interface ServerProcess {
  readonly pid: number;
  /** The whole lines stdout printed so far, each parsed as JSON: one that is not whole yet is left out. */
  lines(): Record<string, unknown>[];
  /** Waits until the first line is out, and gives it, parsed. */
  first(ms?: number): Promise<Record<string, unknown>>;
  /** Ends when the process ended, and gives its code and all it printed. */
  readonly ended: Promise<ProcessResult>;
  /** Stops the process by its handle when it still runs, and waits until it is gone. One that ended is left as it is. */
  stop(): Promise<void>;
}

/** The whole JSON lines of a text: what a command line printed, and nothing half-written. */
function linesOf(out: string): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  const pieces = out.split("\n");
  // The last piece has no line break after it: it is whole only once the next is begun.
  for (const piece of pieces.slice(0, -1)) {
    if (piece.trim() === "") continue;
    lines.push(JSON.parse(piece) as Record<string, unknown>);
  }
  return lines;
}

/** Starts Node itself on a file with `args`. It prints JSON lines, one when it is ready to be asked. It is stopped before the folder goes, whatever became of the test. */
export function startNode(r: Rig, file: string, args: string[], options?: { env?: Record<string, string> }): ServerProcess {
  const child = spawn(process.execPath, [file, ...args], {
    // What the test's own process has, and what the test adds: nothing of the machine is hidden from the child.
    env: { ...process.env, ...options?.env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  const pid = child.pid;
  if (pid === undefined) {
    child.kill(KILL);
    throw new Error(`${file} could not be started: no process was made`);
  }
  const kept = { out: "", err: "" };
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    kept.out += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    kept.err += text;
  });
  // A child that could not be started is said through `close` as well, with a code of null.
  const ended = new Promise<ProcessResult>((resolve) => {
    child.once("error", () => undefined);
    child.once("close", (code) => resolve({ code, out: kept.out, err: kept.err }));
  });
  const started: ServerProcess = {
    pid,
    lines: () => linesOf(kept.out),
    first: async (ms) => {
      await until(() => linesOf(kept.out).length > 0, `the first line of ${file}`, ms ?? PATIENCE);
      return linesOf(kept.out)[0];
    },
    ended,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        await ended;
        return;
      }
      // By its handle, never by a name, and with the signal no process answers.
      child.kill(KILL);
      let guard: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => {
        guard = setTimeout(() => reject(new Error(`the process ${pid} did not end: it was stopped five seconds ago, and it may run still`)), STOP_LIMIT_MS);
      });
      try {
        await Promise.race([ended, late]);
      } finally {
        clearTimeout(guard);
      }
    },
  };
  r.processes.push(started);
  return started;
}

/** Starts the command line of the company of the rig on `args`. */
export function startCli(r: Rig, args: string[], options?: { env?: Record<string, string> }): ServerProcess {
  return startNode(r, ENTRY, args, options);
}
