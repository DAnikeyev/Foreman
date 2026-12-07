// How the launcher starts the server (§6.21): on node's `spawn`, detached and with no window, stdin closed
// and stdout and stderr on the log the launcher opened. The child is handed back to be let go, and so it
// outlives the command and the window that ran it. Nothing here is a shell, and nothing waits for the child:
// a program that cannot be started is said by an event, and that event is a line of the log.

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import type { LaunchOptions } from "./types.ts";

/** What the launcher needs of a child node started: it is let go, and its failure to start is an event, not a throw. */
export interface SpawnedChild {
  once(event: "error", listener: (error: Error) => void): unknown;
  unref(): void;
}

/** The options the launcher gives node's `spawn`: detached, with no window, with no shell, and with the log for its output. */
export interface DetachedOptions {
  cwd: string;
  detached: true;
  windowsHide: true;
  shell: false;
  stdio: ["ignore", number, number];
}

/** node:child_process `spawn` as the launcher uses it: a test gives a fake, and sees the options. */
export type NodeSpawn = (file: string, args: string[], options: DetachedOptions) => SpawnedChild;

/** What an error says, as a line of the log keeps it. */
function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The `spawn` of the launcher: the child is started detached and hidden, and is given back to be let go. */
export function launcherSpawn(spawn: NodeSpawn, log: string): NonNullable<LaunchOptions["spawn"]> {
  return (file, args, options) => {
    const child = spawn(file, args, { cwd: options.cwd, detached: true, windowsHide: true, shell: false, stdio: ["ignore", options.logFd, options.logFd] });
    // It is caught here, or it would end the command: the start goes on to its wait, and says then that nothing answered.
    child.once("error", (error) => appendFileSync(log, `the server could not be started: ${said(error)}\n`));
    return child;
  };
}
