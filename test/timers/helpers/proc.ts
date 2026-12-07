// The programs the tests of the never-twice rule start as other processes, and how they are started:
// Node itself, with no window and no shell, and stopped by its handle and never by its name.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A second process on one ledger: it waits for a file that says "go", calls `check` and writes what it did. */
export const RACER: string = join(HERE, "racer.ts");
/** A process that is stopped inside the transaction that spends a moment. */
export const CRASHER: string = join(HERE, "crasher.ts");
/** A process that begins the looks and ends without stopping them. */
export const LOOKER: string = join(HERE, "looker.ts");

export interface Exit {
  /** Null when the test stopped the child by its handle. */
  code: number | null;
  out: string;
  err: string;
}

export interface Child {
  /** What the child ended with, when it has. */
  readonly exited: Promise<Exit>;
  /** Stops it by its handle. A child that ended already is left as it is. */
  kill(): void;
}

/** Starts Node itself on `args`. What the child writes is kept whole: the tests read a line of it. */
export function startNode(args: string[], cwd: string): Child {
  const child = spawn(process.execPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
  const kept = { out: "", err: "" };
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    kept.out += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    kept.err += text;
  });
  const exited = new Promise<Exit>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, out: kept.out, err: kept.err }));
  });
  return { exited, kill: () => child.kill() };
}

/**
 * Ends the children of a test, whatever became of it, and waits until each is gone: in a `finally`,
 * so that it runs before the folder of the world is removed, which Windows refuses while a process
 * still has a file of it open. A child that never started is let go.
 */
export async function endAll(children: readonly Child[]): Promise<void> {
  for (const child of children) child.kill();
  await Promise.all(children.map((child) => child.exited.catch(() => undefined)));
}
