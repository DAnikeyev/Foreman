// A copy of the example company for every test (docs/ARCHITECTURE.md, section 7.14): a folder in
// the temporary files, made from `examples/research-desk` without its state, with `server.port` 0
// (section 2.4), so that nothing here asks the port of the machine. The example of the repository is
// never written into: what a test runs is always its copy.
//
// Nothing here reaches the machine beyond the loopback: no model, no network, and the clock is the
// test's. A test that starts the command line or a session gives the copy the clock of the machine
// instead, because a process of the command line opens the ledger with that one, and nothing a test
// does moves it: the two clocks must not be mixed on one ledger.
//
// Every app opened through the rig is closed before the folder goes, the last opened first, and a
// server on one is stopped by that close; every process a test started is ended first, by its pid.
// Windows removes no file that is still open.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { spawn } from "node:child_process";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { json, request } from "../../core/helpers/request.ts";
import type { Answer } from "../../core/helpers/request.ts";
import type { FakeClock } from "../../core/helpers/clock.ts";
import { makeWorld, until } from "../../core/helpers/world.ts";
import type { World } from "../../core/helpers/world.ts";
import { openApp, startServe, systemClock } from "../../../src/index.ts";
import type { App, AppOptions, Ctx, ServeHandle, ServeOptions } from "../../../src/index.ts";

export { json };
export type { Answer };

/** The JSON of an answer, of the shape a test names: every answer of the page is JSON, of the shape its row says (section 6.16). */
export function body<T>(answer: Answer): T {
  return JSON.parse(answer.text) as T;
}

/** The example as it stands in the repository: what every test copies. */
export const EXAMPLE: string = fileURLToPath(new URL("../../../examples/research-desk/", import.meta.url));

/** The entry of the command line, as a process is started on it. */
export const ENTRY: string = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));

/** Every file of the example, as the layout of section 6.22 names it. A test copies these and nothing else, and another one fails when the folder holds more. */
export const FILES: readonly string[] = [
  "README.md",
  ".gitignore",
  "company/config/company.json",
  "company/config/roles.json",
  "company/config/pipeline.json",
  "company/config/transports.json",
  "company/config/instructions.md",
  "company/roles/researcher/charter.md",
  "company/roles/reviewer/charter.md",
  "company/modules/desk.ts",
  "workers/fake-worker.ts",
];

/** The files of the example under its root, at any depth. */
export function filesOfExample(folder: string = EXAMPLE): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...filesOfExample(file));
    else found.push(relative(EXAMPLE, file).split(sep).join("/"));
  }
  return found.sort();
}

/** The config of a copy, as every test makes it: the company file with `server.port` 0 (section 2.4). */
export function companyOfCopy(): Record<string, unknown> {
  const company = JSON.parse(readFileSync(join(EXAMPLE, "company/config/company.json"), "utf8")) as Record<string, unknown>;
  return { ...company, server: { port: 0 } };
}

/** How long a test waits for a process to come up or to end: past it something is wrong, and the test says so. */
export const PATIENCE = 30_000;
/** The signal no process answers: a test that ends a process ends it, whatever state it is in. */
const KILL: NodeJS.Signals = "SIGKILL";

/** The clock of the machine, as the world of a test takes one: it moves by itself, and nothing here moves it. */
const machine = (): FakeClock => ({ now: systemClock(), set: () => undefined, advance: () => undefined });

/** The intervals of a server of a test: a look and a ping come in well under a second, and a test waits for neither. */
const QUICK: ServeOptions = { lookMs: 20, pingMs: 80 };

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

/** Ends a process by its pid, never by its name, and waits until it is gone. One that is gone already is left as it is. */
export async function endProcess(pid: number): Promise<void> {
  if (!alive(pid)) return;
  try {
    process.kill(pid, KILL);
  } catch {
    // It went between the two questions.
  }
  await until(() => !alive(pid), `the process ${pid} to be gone`, PATIENCE);
}

/** What `server.json` of a copy says of its server (section 6.21), as a process of the machine wrote it. */
export interface ServerFile {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  root: string;
  version: string;
}

/** What a process printed: the command line prints one JSON line, and a session of the fake worker prints one too. */
export interface Line {
  /** Null when the process was stopped because it did not end in time. */
  code: number | null;
  out: string;
  err: string;
  /** The first line of stdout as a JSON object; undefined when there is none. */
  line: Record<string, unknown> | undefined;
}

export interface Served {
  readonly app: App;
  readonly handle: ServeHandle;
  get(path: string): Promise<Answer>;
  /** A POST with the token of the server; a token of null sends none. */
  post(path: string, body?: unknown, token?: string | null): Promise<Answer>;
}

export interface Rig {
  readonly root: string;
  /** The clock of the copy: the test's, or the machine's when the rig was asked for that one. */
  readonly clock: FakeClock;
  /** A context of the test's own on the copy, on the clock of the rig: what another process is. It reads the ledger; the work goes through an app. */
  readonly ctx: Ctx;
  /** The entry of the command line, absolute. */
  readonly entry: string;
  /** The fake worker of the copy, absolute. */
  readonly worker: string;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Writes a file under the root, with its folders. */
  write(path: string, text: string): void;
  /** A file under the root, as text. */
  read(path: string): string;
  exists(path: string): boolean;
  /** Opens an app of the copy on the clock of the rig. It is closed before the folder goes; a server on it is stopped first. */
  open(options?: AppOptions): Promise<App>;
  /** Runs the server of an app (one opened here unless it is given) on any free port. */
  serve(options?: ServeOptions & { app?: App }): Promise<Served>;
  /** Whether nothing answers the port. */
  silent(port: number): Promise<boolean>;
  get(port: number, path: string): Promise<Answer>;
  /** A POST with the token in the header the company names. */
  post(port: number, path: string, body?: unknown, token?: string | null): Promise<Answer>;
  /** The command line as a child process, on the copy: Node itself on its entry, with no shell and no window. */
  cli(args: string[]): Promise<Line>;
  /** One turn of a session of the fake worker (section 6.22, `--entry`). */
  session(name: string, ...more: string[]): Promise<Line>;
  /** The fake worker as the program of a transport is started (section 6.22, `--prompt-file`). */
  program(promptFile: string, ...more: string[]): Promise<Line>;
  /** `server.json` of the copy. */
  serverFile(): ServerFile;
  /** Processes of the machine a test started on this copy. Each is ended before the folder goes, the last started first. */
  readonly processes: { stop(): Promise<void> }[];
  /** Ends every process, closes every app, then removes the folder. A second call does nothing. */
  close(): Promise<void>;
}

/** Starts Node itself on a file with `args`, in the root. It is ended before the folder goes, whatever became of the test. A process that does not end in `PATIENCE` is stopped by its handle, and its code is null. */
function startNode(rig: Rig, file: string, args: string[]): Promise<Line> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd: rig.root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
    const kept = { out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      kept.out += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      kept.err += text;
    });
    let stopped = false;
    const guard = setTimeout(() => {
      stopped = true;
      child.kill(KILL);
    }, PATIENCE);
    const ended = new Promise<Line>((done) => {
      child.once("close", (code) => {
        clearTimeout(guard);
        const first = kept.out.split("\n").find((line) => line.trim() !== "");
        let line: Record<string, unknown> | undefined;
        try {
          const parsed: unknown = first === undefined ? undefined : JSON.parse(first);
          line = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
        } catch {
          line = undefined;
        }
        done({ code: stopped ? null : code, out: kept.out, err: kept.err, line });
      });
    });
    const stop = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) {
        await ended;
        return;
      }
      // By its handle, never by its name, and with the signal no process answers.
      stopped = true;
      child.kill(KILL);
      await ended;
    };
    // From its first moment the process is one the test has to end: a failure between the start and the end must not leave it running.
    rig.processes.push({ stop });
    // A program that cannot be started is said by `close` as well, with a code of null; the error is kept from ending the test.
    child.once("error", () => undefined);
    void ended.then((line) => {
      const at = rig.processes.findIndex((one) => one.stop === stop);
      if (at !== -1) rig.processes.splice(at, 1);
      resolve(line);
    }, reject);
  });
}

export interface RigOptions {
  /** The clock of the machine for the copy: for a test that starts the command line or a session in another process. */
  machine?: boolean;
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  const clock = options.machine ? machine() : undefined;
  // The copy is made by `makeWorld` and its `files` (section 7.1): nothing of it is committed but the example's own files.
  const files: Record<string, string> = {};
  for (const path of FILES) files[path] = readFileSync(join(EXAMPLE, ...path.split("/")), "utf8");
  files["company/config/company.json"] = `${JSON.stringify(companyOfCopy(), null, 2)}\n`;
  const world: World = makeWorld({ files, clock });
  const opened: App[] = [];
  const processes: Rig["processes"] = [];
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      // The processes of the machine first, then the apps, the last opened first; and every one even when one fails: what came
      // after a fault is its consequence, as a folder a server still holds. A process that outlived its test holds files of the folder, and the suite.
      const faults: unknown[] = [];
      for (const one of [...processes].reverse()) {
        try {
          await one.stop();
        } catch (error) {
          faults.push(error);
        }
      }
      for (const app of opened.reverse()) {
        try {
          await app.close();
        } catch (error) {
          faults.push(error);
        }
      }
      try {
        await world.close();
      } catch (error) {
        faults.push(error);
      }
      if (faults.length > 0) throw faults[0];
    })());
  t.after(close);

  const file = (path: string): string => join(world.root, ...path.split("/"));
  const openedHere = async (more: AppOptions = {}): Promise<App> => {
    const app = await openApp(world.root, { clock: world.clock.now, ...more });
    opened.push(app);
    return app;
  };
  const posted = (port: number, path: string, body: unknown, token: string | null | undefined): Promise<Answer> =>
    request(port, "POST", path, { body, headers: token === null || token === undefined ? {} : { [world.ctx.company.tokenHeader]: token } });

  const made: Rig = {
    root: world.root,
    clock: world.clock,
    ctx: world.ctx,
    entry: ENTRY,
    worker: file("workers/fake-worker.ts"),
    processes,
    file,
    write: (path, text) => {
      mkdirSync(dirname(file(path)), { recursive: true });
      writeFileSync(file(path), text, "utf8");
    },
    read: (path) => readFileSync(file(path), "utf8"),
    exists: (path) => existsSync(file(path)),
    open: openedHere,
    serve: async (options = {}) => {
      const app = options.app ?? (await openedHere());
      const { app: _app, port, ...serve } = options;
      const handle = await startServe(app, { ...QUICK, ...serve, port: port ?? undefined });
      return { app, handle, get: (path) => request(handle.port, "GET", path), post: (path, body, token = handle.token) => posted(handle.port, path, body, token) };
    },
    silent: async (port) => {
      try {
        await request(port, "GET", "/api/health");
        return false;
      } catch {
        return true;
      }
    },
    get: (port, path) => request(port, "GET", path),
    post: posted,
    cli: (args) => startNode(made, ENTRY, [...args, "--root", world.root]),
    session: (name, ...more) => startNode(made, made.worker, ["--entry", ENTRY, "--root", world.root, "--as", name, ...more]),
    program: (promptFile, ...more) => startNode(made, made.worker, ["--prompt-file", promptFile, "--root", world.root, ...more]),
    serverFile: () => JSON.parse(made.read("company/state/server.json")) as ServerFile,
    close,
  };
  return made;
}
