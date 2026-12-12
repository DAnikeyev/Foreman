// A company of the test's own: a folder in the temporary files, with a clock the test moves. The tests
// of every area start from here, so nothing here waits for a real interval, and nothing here reaches
// the machine: no credential store, no network, no agent.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeCtx, openCtx } from "../../../src/core/index.ts";
import type { CompanyPaths, Ctx } from "../../../src/core/index.ts";
import { fakeClock } from "./clock.ts";
import type { FakeClock } from "./clock.ts";

/** The fake worker program of the tests (fake-worker.ts), as a path: started with `process.execPath`. */
export const FAKE_WORKER: string = join(dirname(fileURLToPath(import.meta.url)), "fake-worker.ts");

export function makeTempDir(prefix: string): string {
  // The real path, as the kernel makes one: a context keeps the real path of its root, and the two are then
  // the same text. The system's own spelling: where a folder has a short name beside its long one, as the
  // temporary files of a Windows machine that runs the suite unattended do, the two would differ.
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix.endsWith("-") ? prefix : `${prefix}-`)));
}

/** Removes a folder and what is in it, trying again for Windows: about three seconds at the most, and then it throws and says what to close. */
export async function removeDir(dir: string): Promise<void> {
  // A program of the system, an indexer or an antivirus, may hold a file of the folder for a moment,
  // and it lets go of it in well under a second. What is still held after that is held by the test
  // itself: it is said so, and the suite is not held for minutes over it.
  const waits = [0, 100, 200, 400, 800, 1200];
  let last: unknown;
  for (const wait of waits) {
    if (wait > 0) await sleep(wait);
    if (!existsSync(dir)) return;
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      last = error;
    }
  }
  const said = last instanceof Error ? last.message : String(last);
  throw new Error(
    `the folder ${dir} could not be removed (${said}). Close the ledger, the server and every child of the test first: Windows removes no file that is still open`,
  );
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `what` every 25 ms and throws `timed out waiting for {label}` after `timeoutMs` (5000 unless given). */
export async function until(what: () => boolean | Promise<boolean>, label: string, timeoutMs?: number): Promise<void> {
  const limit = timeoutMs ?? 5000;
  // The time of the machine, and not the clock of the test: a test moves that one while it waits.
  const started = performance.now();
  while (!(await what())) {
    if (performance.now() - started > limit) throw new Error(`timed out waiting for ${label}`);
    await sleep(25);
  }
}

/** A port nobody listens on: it listens on 0, reads the port and closes. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))));
  return port;
}

/** A pid no process runs under. */
export function deadPid(): number {
  // High numbers, which a system gives last, so that none is in use. Windows gives them in steps of
  // four. A system that has no pid so high at all does not always say "no such process" of one, and
  // then the range below is asked: macOS, for one, has no pid above 99999.
  for (const top of [4_000_000, 99_996, 32_760]) {
    for (let pid = top; pid > top - 10_000; pid -= 4) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return pid;
      }
    }
  }
  throw new Error("no process id was found that nothing runs under");
}

export interface RunResult {
  /** The exit code of the child. Null when the helper stopped it because it did not end in time. */
  code: number | null;
  out: string;
  err: string;
}

/** Starts Node itself on `args`: with no window and no shell. A child that does not end in `timeoutMs` (20000 unless given) is stopped by its handle, never by a name. */
export function runNode(args: string[], options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: options?.cwd,
      // What the test's own process has, and what it adds: nothing of the machine is hidden from the child.
      env: { ...process.env, ...options?.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
    // The last of what each stream wrote: enough for one JSON line and an error.
    const kept = { out: "", err: "" };
    const tail = (stream: "out" | "err") => (text: string) => {
      kept[stream] = (kept[stream] + text).slice(-64 * 1024);
    };
    child.stdout.setEncoding("utf8").on("data", tail("out"));
    child.stderr.setEncoding("utf8").on("data", tail("err"));
    let stopped = false;
    const guard = setTimeout(() => {
      stopped = true;
      child.kill();
    }, options?.timeoutMs ?? 20_000);
    child.once("error", (error) => {
      clearTimeout(guard);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(guard);
      // A system says a stopped child ended with a code of its own: it was stopped, and that is said here.
      resolve({ code: stopped ? null : code, out: kept.out, err: kept.err });
    });
  });
}

export interface WorldOptions {
  /** What each config file holds; a file is written for each that is given. */
  company?: Record<string, unknown>;
  roles?: unknown;
  pipelines?: unknown;
  transports?: unknown;
  /** Other files, by path relative to the root. */
  files?: Record<string, string>;
  clock?: FakeClock;
}

export interface World {
  /** The root: a fresh temporary folder with a company in it. */
  root: string;
  clock: FakeClock;
  ctx: Ctx;
  paths: CompanyPaths;
  write(path: string, content: string): void;
  read(path: string): string;
  /** A second context on the same root and clock: what another process is. `close` closes it too. */
  reopen(): Ctx;
  /** Closes every context, then removes the folder. */
  close(): Promise<void>;
}

const CONFIG: [name: keyof Pick<WorldOptions, "company" | "pipelines" | "transports" | "roles">, file: string][] = [
  ["company", "company.json"],
  ["roles", "roles.json"],
  ["pipelines", "pipeline.json"],
  ["transports", "transports.json"],
];

export function makeWorld(options?: WorldOptions): World {
  const given = options ?? {};
  const root = makeTempDir("foreman-test");
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  for (const [name, file] of CONFIG) {
    if (given[name] !== undefined) write(`company/config/${file}`, JSON.stringify(given[name], null, 2));
  }
  for (const [path, content] of Object.entries(given.files ?? {})) write(path, content);

  const clock = given.clock ?? fakeClock();
  const opened: Ctx[] = [];
  const open = (): Ctx => {
    const ctx = openCtx(root, { clock: clock.now });
    opened.push(ctx);
    return ctx;
  };
  let ctx: Ctx;
  try {
    ctx = open();
  } catch (error) {
    // A company the opening refused leaves no folder behind.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    root,
    clock,
    ctx,
    paths: ctx.paths,
    write,
    read: (path) => readFileSync(join(root, path), "utf8"),
    reopen: open,
    close: async () => {
      for (const one of opened) closeCtx(one);
      opened.length = 0;
      await removeDir(root);
    },
  };
}
