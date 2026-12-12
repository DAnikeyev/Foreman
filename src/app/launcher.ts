// The launcher (§6.21): `start`, `stop`, and the probe that `status` and `doctor` use. These are the
// commands that talk to the server over HTTP; every other command works on the ledger alone.
//
// The launcher never starts a second server of a company, and never stops a process it was not told
// of: a pid is killed only when the server named it over HTTP and `server.json`, which carries the
// token, names the same one, for an answer alone is anybody's who holds the port. The server it
// starts is detached and has no window, so it outlives the command and the window that ran it.

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import type { LaunchResult } from "../cli/index.ts";
import { ForemanError, isRecord, iso, query, sameRoot, toRelative } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { getRun, stagesOf } from "../pipeline/index.ts";
import { readServerFile, removeServerFile } from "./server-file.ts";
import { launcherSpawn } from "./spawn.ts";
import type { NodeSpawn } from "./spawn.ts";
import type { LaunchOptions } from "./types.ts";

/** The one address the server answers on (§6.17). */
const LOOPBACK = "127.0.0.1";
/** The two routes of the server the launcher asks. */
const HEALTH = "/api/health";
const STOP = "/api/stop";
/** How long one ask waits for an answer (§6.21). */
const ASK_MS = 1500;
/** How often `start` asks again, and how long at the most (§6.21). */
const POLL_MS = 500;
const WAIT_MS = 20_000;
/** How often a stop asks whether the server still answers. */
const LOOK_MS = 300;
/** How long the server is given to stop answering: after `POST /api/stop`, after each way it is killed (§6.21). */
const GRACEFUL_MS = 10_000;
const KILLED_MS = 5_000;
/** The signal no process answers. A plain kill is a term where the system has signals, and a server of Foreman answers a term as it answers `POST /api/stop`. */
const KILL: NodeJS.Signals = "SIGKILL";
/** How many lines of its log a start that failed shows, and the most they hold (§6.21). */
const TAIL_LINES = 4;
const TAIL_CHARS = 2000;

type Init = { method: string; headers: Record<string, string> };

/** Who answered `/api/health` on the port (§6.21). */
type Answered = { side: "nothing" } | { side: "mine"; pid: number | null } | { side: "company"; root: string } | { side: "program" };

/** A run that is still going on, as `stop` names it (§6.21). */
interface ActiveRun {
  id: string;
  status: string;
  /** The stage a running run is at; null for a queued or a waiting run. */
  stage: string | null;
}

const address = (port: number): string => `http://${LOOPBACK}:${port}`;

/** A wait in seconds, as a message says it: `20 s`, `0.15 s`. */
const seconds = (ms: number): string => `${Number((ms / 1000).toFixed(3))} s`;

function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The port a launcher command asks (§6.21, D85): that of the company file; when it is 0, that of `server.json`, which is there while a server runs; null when there is none to ask. */
function askedPort(ctx: Ctx): number | null {
  const wanted = ctx.company.server.port;
  if (wanted !== 0) return wanted;
  const file = readServerFile(ctx);
  return file !== null && file.port > 0 && file.port <= 65_535 ? file.port : null;
}

const sleepOf = (options: LaunchOptions): ((ms: number) => Promise<void>) => options.sleep ?? ((ms) => new Promise<void>((end) => setTimeout(end, ms)));

/** node's own `spawn`, as the `spawn` of the launcher takes it (spawn.ts). */
const nodeSpawn: NodeSpawn = (file, args, options) => spawn(file, args, options);

/**
 * Asks a route of the server on the port. Gives the JSON that answered; null when nothing did, which
 * is a connection refused, a timeout, or a port nobody listens on. Something that answered and is no
 * server of Foreman gives an object that says so: it must not read as silence.
 */
async function ask(options: Pick<LaunchOptions, "fetch">, port: number, route: string, init?: Init): Promise<unknown> {
  // Node's own `fetch`, with 1.5 s to answer, unless a test gives one.
  const fetch = options.fetch ?? ((url: string, given?: Init) => globalThis.fetch(url, { ...given, signal: AbortSignal.timeout(ASK_MS) }));
  try {
    const response = await fetch(`${address(port)}${route}`, init ?? { method: "GET", headers: {} });
    if (!response.ok) return { ok: false };
    try {
      return await response.json();
    } catch {
      return { ok: true };
    }
  } catch {
    return null;
  }
}

/** Whether the JSON is the health of a server of Foreman, and of which company: `app.root` names it (§6.19). */
function whoAnswered(answer: unknown, root: string): Answered {
  if (answer === null) return { side: "nothing" };
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.app) || typeof answer.app.root !== "string" || answer.app.root === "") return { side: "program" };
  const other = answer.app.root;
  // The same folder, as the disk names both; a root that is not absolute is another program's answer.
  if (!sameRoot(other, root)) return isAbsolute(other) ? { side: "company", root: other } : { side: "program" };
  const pid = answer.app.pid;
  return { side: "mine", pid: typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? pid : null };
}

/**
 * The server of this company that answers now (§6.21): its port and the process it says it is, or
 * null when none does. `serve` asks before it starts: two servers of one company would lease the
 * same jobs, and on port 0 nothing else would say no.
 */
export async function serverOf(ctx: Ctx): Promise<{ port: number; pid: number | null } | null> {
  const port = askedPort(ctx);
  if (port === null) return null;
  const who = whoAnswered(await ask({}, port, HEALTH), ctx.root);
  return who.side === "mine" ? { port, pid: who.pid } : null;
}

/** What `start` says when another holds the port (§6.21). */
function takenBy(who: Answered, port: number): string {
  return who.side === "company"
    ? `port ${port} is held by Foreman of another company (${who.root}): change server.port in company/config/company.json`
    : `port ${port} is taken by another program: change server.port in company/config/company.json`;
}

/**
 * Asks `what` until `done` says to stop: at once, and then every `stepMs`, until `ms` of the clock have
 * passed. Gives what was asked last. The clock is the context's and the sleep the one given: a test
 * moves the one and shortens the other, and never waits. A clock that stands still ends the wait too:
 * no more asks than the wait holds steps, the last one at its end.
 */
async function poll<T>(options: LaunchOptions, ms: number, stepMs: number, what: () => Promise<T>, done: (last: T) => boolean): Promise<T> {
  const sleep = sleepOf(options);
  const limit = options.ctx.clock() + ms;
  const most = Math.ceil(ms / stepMs) + 1;
  for (let asks = 1; ; asks += 1) {
    const last = await what();
    if (done(last)) return last;
    const now = options.ctx.clock();
    if (now >= limit || asks >= most) return last;
    await sleep(Math.min(stepMs, limit - now));
  }
}

/** Whether the port stops answering within `ms` (§6.21): asked at once, and then every `LOOK_MS`. */
async function stopsAnswering(options: LaunchOptions, port: number, ms: number): Promise<boolean> {
  return (await poll(options, ms, LOOK_MS, () => ask(options, port, HEALTH), (answer) => answer === null)) === null;
}

/** The last lines of the server's log (§6.21): what a start that failed shows. "" when there is no log. */
function tailOf(ctx: Ctx): string {
  let text: string;
  try {
    text = readFileSync(ctx.paths.log, "utf8");
  } catch {
    return "";
  }
  const tail = text
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() !== "")
    .slice(-TAIL_LINES)
    .join("\n");
  return tail.length > TAIL_CHARS ? `…${tail.slice(-TAIL_CHARS)}` : tail;
}

/** Opens the page in the browser the machine uses by default (§6.21). Started detached and hidden, and waited for by nobody. */
function openInBrowser(url: string): void {
  // The opener is each system's own, and nowhere else is one named.
  const opener: [string, string[]] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  const opened = spawn(opener[0], opener[1], { detached: true, stdio: "ignore", windowsHide: true, shell: false });
  opened.on("error", () => undefined);
  opened.unref();
}

/** The line of a start, with the page opened unless `--quiet`: whenever this company's server answers, and never when another answers or none does (§6.21). */
function withPage(options: LaunchOptions & { quiet: boolean }, line: LaunchResult): LaunchResult {
  if (!options.quiet) {
    try {
      (options.open ?? openInBrowser)(String(line.address));
    } catch {
      // An opener that cannot be started is not an error of `start`: nothing is said of it, and `address` is in the line.
    }
  }
  return line;
}

export async function launcherStart(options: LaunchOptions & { quiet: boolean }): Promise<LaunchResult> {
  const { ctx } = options;
  const log = toRelative(ctx.root, ctx.paths.log);

  // 1. A server of this company may run already: then nothing is started, and the page is opened as after a start (D90).
  const asked = askedPort(ctx);
  if (asked !== null) {
    const who = whoAnswered(await ask(options, asked, HEALTH), ctx.root);
    if (who.side === "mine") return withPage(options, { ok: true, alreadyRunning: true, address: address(asked), pid: who.pid, opened: !options.quiet });
    if (who.side !== "nothing") return { ok: false, command: "start", error: takenBy(who, asked) };
  }

  // 2. Nothing of this company's answers: the server is started, and is let go.
  mkdirSync(dirname(ctx.paths.log), { recursive: true });
  const logFd = openSync(ctx.paths.log, "a");
  let child: { unref(): void };
  try {
    // The line goes in before the server can write, so that what the server says follows it.
    writeSync(logFd, `--- started ${iso(ctx.clock())} by the launcher ---\n`);
    child = (options.spawn ?? launcherSpawn(nodeSpawn, ctx.paths.log))(process.execPath, [options.entry, "serve", "--root", ctx.root], { cwd: ctx.root, logFd });
  } finally {
    // The child has a handle of its own: this one must go, or Windows holds the log.
    closeSync(logFd);
  }
  child.unref();

  // 3. Every 500 ms, for 20 s. With `server.port` 0 the port is that of `server.json`, as soon as the child has written it.
  const waitMs = options.waitMs ?? WAIT_MS;
  let askedLast: string | null = null;
  const waited = await poll(
    options,
    waitMs,
    POLL_MS,
    async () => {
      const port = askedPort(ctx);
      if (port === null) return null;
      askedLast = address(port);
      return { port, who: whoAnswered(await ask(options, port, HEALTH), ctx.root) };
    },
    (got) => got !== null && got.who.side !== "nothing",
  );
  if (waited !== null && waited.who.side === "mine") {
    return withPage(options, { ok: true, address: address(waited.port), pid: waited.who.pid, opened: !options.quiet, log });
  }
  // Another answers: the page is never opened. None does: the child is not waited for in any other way, and the last lines of its log say why (§6.21).
  const tail = tailOf(ctx);
  if (waited !== null && waited.who.side !== "nothing") return { ok: false, command: "start", error: takenBy(waited.who, waited.port), log, tail };
  return {
    ok: false,
    command: "start",
    error: askedLast === null ? `the server did not answer in ${seconds(waitMs)}` : `the server did not answer on ${askedLast} in ${seconds(waitMs)}`,
    log,
    tail,
  };
}

/** The runs that are active (`queued`, `running`, `waiting`), the oldest first, each with the stage a running run is at (§6.21). */
function activeRuns(ctx: Ctx): ActiveRun[] {
  return query(ctx.ledger, "SELECT id FROM runs WHERE status IN ('queued', 'running', 'waiting') ORDER BY createdAt, rowid").flatMap((row) => {
    const id = String(row.id);
    const run = getRun(ctx, id);
    // Read again through the pipeline: a run may have ended between the two reads.
    if (run === undefined || !["queued", "running", "waiting"].includes(run.status)) return [];
    return [{ id, status: run.status, stage: run.status === "running" ? (stagesOf(ctx, id).find((stage) => stage.status === "running")?.name ?? null) : null }];
  });
}

/**
 * Ends the process of a pid the server named over HTTP (§6.21): with a term, as `process.kill` gives
 * one, unless a signal is named. Never a pid read from a file alone, and never by a name (§2.3).
 */
function kill(pid: number, signal?: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    // Gone already is what was wanted.
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    throw new ForemanError("app.stop", `process ${pid} could not be stopped: ${said(error)}`);
  }
}

export async function launcherStop(options: LaunchOptions): Promise<LaunchResult> {
  const { ctx } = options;

  // 1. Nothing of this company's answers. A `server.json` that is there is stale: the server that wrote it is gone, or another program holds its port.
  const port = askedPort(ctx);
  const who: Answered = port === null ? { side: "nothing" } : whoAnswered(await ask(options, port, HEALTH), ctx.root);
  if (port === null || who.side === "nothing" || who.side === "program") {
    return removeServerFile(ctx, () => true) ? { ok: true, running: false, removed: "a stale server.json" } : { ok: true, running: false };
  }
  // 2. Another company's server holds the port: nothing is stopped.
  if (who.side === "company") {
    return { ok: false, command: "stop", error: `port ${port} is held by Foreman of another company (${who.root}): nothing was stopped` };
  }

  // 3. This company's server answers. The runs are read first; then only the pid it named over HTTP is stopped.
  const pid = who.pid;
  if (pid === null) return { ok: false, command: "stop", error: `the server on ${address(port)} did not say which process it is: nothing was stopped` };
  const file = readServerFile(ctx);
  // Two must name the same process before anything is stopped: the answer, which anybody who holds the port can give, and `server.json`, which the server of this company wrote.
  if (file === null || file.pid !== pid) {
    const said = file === null ? "there is no server.json" : `server.json names process ${file.pid}`;
    return { ok: false, command: "stop", error: `the server on ${address(port)} says it is process ${pid} and ${said}: nothing was stopped` };
  }
  const runs = activeRuns(ctx);
  // The graceful way needs the token, which only `server.json` has: with a file that names the server, the token is its own.
  const token = file.token !== "" ? file.token : null;
  let graceful = false;
  if (token !== null) {
    await ask(options, port, STOP, { method: "POST", headers: { [ctx.company.tokenHeader]: token } });
    graceful = await stopsAnswering(options, port, GRACEFUL_MS);
  }
  let removed: { removed: string } | undefined;
  if (!graceful) {
    // It still answers, or there was no token: the pid is killed, and has 5 s.
    kill(pid);
    let gone = await stopsAnswering(options, port, KILLED_MS);
    // Where the system has signals, that kill was a term, and a server of Foreman answers a term with the stop that already failed to end.
    // One that still answers is killed with the signal no process answers, and has 5 s more. On Windows every kill ends a process alike.
    if (!gone) {
      kill(pid, KILL);
      gone = await stopsAnswering(options, port, KILLED_MS);
    }
    // What could not be ended is not said to be ended.
    if (!gone) return { ok: false, command: "stop", error: `the server on ${address(port)} still answers after it was killed: it was not stopped`, runs };
    // A server that was killed removes no file of its own: its `server.json` is stale from now on, and is said so as a stale one is.
    if (removeServerFile(ctx, (there) => there.pid === pid)) removed = { removed: "a stale server.json" };
  }
  // 4. A run that was going on is taken up where it stood at the next start.
  return { ok: true, stopped: pid, graceful, runs, ...(removed ?? {}) };
}

/** What a probe of the port gave (§6.21): the port asked, or null when there was none to ask, and the JSON that answered `/api/health`, or null when nothing did. What the doctor and `status` use. */
export async function launcherProbe(options: LaunchOptions): Promise<{ port: number | null; answer: unknown }> {
  const port = askedPort(options.ctx);
  return { port, answer: port === null ? null : await ask(options, port, HEALTH) };
}
