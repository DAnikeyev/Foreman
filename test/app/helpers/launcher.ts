// What the launcher talks to, as fakes (§6.21; tests 17 to 26 and 28 of §7.13): the server on a port, which
// a script answers or leaves silent; node's `spawn`, which sees with what options the server is started; the
// opener of the page; and the sleep, which moves the clock of the test and waits for nothing. Nothing here
// asks the machine: the port is one the fakes answer on, and no connection is made.
//
// What the launcher gives the fakes is what the contract says of a start: the tests read it off them.

import assert from "node:assert/strict";
import { launcherProbe, launcherStart, launcherStop } from "../../../src/app/index.ts";
import type { LaunchOptions } from "../../../src/app/index.ts";
import { launcherSpawn } from "../../../src/app/spawn.ts";
import type { DetachedOptions } from "../../../src/app/spawn.ts";
import type { LaunchResult } from "../../../src/cli/index.ts";
import { isRecord, iso, VERSION } from "../../../src/core/index.ts";
import type { Rig } from "./rig.ts";

/** A port that is no port of the machine: what the fakes answer on (§2.4). */
export const PORT = 4500;
/** How long a start of a test waits for the server: three steps of its poll, by the clock of the test. */
export const WAIT_MS = 1500;
/** A pid no process runs under: what the server of a test says of itself. */
export const PID = 4601;
/** A token as a server writes one: 24 bytes in hex. */
export const TOKEN = "0123456789abcdef".repeat(3);

/** Where the launcher's files are, relative to the root (§6.21). */
export const LOG = "company/state/foreman.log";
export const SERVER = "company/state/server.json";
/** The route of the server the launcher asks; `/api/stop` is asked where it is asked. */
const HEALTH = "/api/health";
export const ADDRESS = `http://127.0.0.1:${PORT}`;

/** One ask the launcher made. */
export interface Call {
  port: number;
  route: string;
  method: string;
  headers: Record<string, string>;
}

/** A start of the server node the launcher made: what it gave node's `spawn`, and the door through which a child says it could not start. */
interface Spawned {
  file: string;
  args: string[];
  options: DetachedOptions;
  /** Says that the program could not be started, as node does by an event: a line goes to the log. */
  fail(error: Error): void;
}

/**
 * What the server answers to an ask: by the port, the route, and how many times that port was asked
 * for that route. `null`: nothing answers. `{ httpStatus: n }`: a status alone. `{ rawText: "…" }`: a
 * body that is no JSON. Anything else is the JSON that answers.
 */
export type Script = (port: number, route: string, ask: number) => unknown;

export interface Fake {
  /** Every ask, in order. */
  readonly calls: Call[];
  /** Every start of the server node the launcher made. */
  readonly spawned: Spawned[];
  /** How many children the launcher let go. */
  letGo: number;
  /** The addresses the opener was asked to open, in order. */
  readonly opened: string[];
  /** The sleeps the launcher asked for, in order. */
  readonly sleeps: number[];
  /** What is done when the server node is started, as a real server does on its own; `logFd` is its output. */
  onSpawn?(spawned: Spawned, logFd: number): void;
  /** What is done after each sleep of the launcher: a server that comes up, or ends, while nobody asks. */
  onSleep?(index: number): void;
  /** The server answers as `script` says from now on: a scene of its own, whose asks are counted from one. */
  answer(script: Script): void;
  /** Nothing answers anywhere. */
  silence(): void;
  /** The options of the launcher on the company of the rig, with the fakes in place. */
  options(more?: Partial<LaunchOptions>): LaunchOptions;
  start(more?: Partial<LaunchOptions> & { quiet?: boolean }): Promise<LaunchResult>;
  stop(): Promise<LaunchResult>;
  probe(): Promise<{ port: number | null; answer: unknown }>;
}

/** A start that went well, with what a test reads of it as what it is: a `LaunchResult` keeps its other fields unknown. */
export interface Started {
  ok: true;
  address: string;
  pid: number;
  opened: boolean;
  log: string;
}

/** Says that the start went well, and gives its line typed: when it did not, the test fails with what the start said. */
export function started(line: LaunchResult): Started {
  assert.equal(line.ok, true, `the start failed: ${String(line.error)}`);
  const { address, pid, opened, log } = line;
  assert.deepEqual([typeof address, typeof pid, typeof opened, typeof log], ["string", "number", "boolean", "string"], "the line of a start that went well (§6.21)");
  return { ok: true, address: address as string, pid: pid as number, opened: opened as boolean, log: log as string };
}

/** Splits `http://127.0.0.1:{port}{route}` into the two. */
function split(url: string): { port: number; route: string } {
  const match = /^http:\/\/127\.0\.0\.1:(\d+)(\/.*)$/.exec(url);
  if (match === null) throw new Error(`a url the launcher was not to ask: ${url}`);
  return { port: Number(match[1]), route: match[2] };
}

/** The health of a server of Foreman (§6.19), as one answers `/api/health`: of the company at `root`, in the process `pid`. */
export function health(root: string, pid: number): Record<string, unknown> {
  return {
    ok: true,
    status: "ok",
    app: { pid, startedAt: "2026-01-15T09:00:00.000Z", uptimeSeconds: 0, root, version: VERSION },
    transport: { id: "bridge", lastExit: null, lastError: null },
    findings: [],
  };
}

/** Writes `server.json` of the company, as a server leaves it (§6.21). */
export function serverFile(r: Rig, file: { pid: number; port: number; token?: string }): void {
  r.write(SERVER, `${JSON.stringify({ startedAt: iso(r.world.clock.now()), root: r.world.root, version: VERSION, token: TOKEN, ...file }, null, 2)}\n`);
}

/** The asks of a GET on each port, in order, as a test expects them. */
export function asked(...ports: number[]): Call[] {
  return ports.map((port) => ({ port, route: HEALTH, method: "GET", headers: {} }));
}

/** One ask made of `process.kill`: the pid, and the signal named, or none for a plain kill. */
export type Kill = [pid: number, signal: NodeJS.Signals | undefined];

/**
 * Stands in for `process.kill` while `run` goes, and gives what it was asked: nothing reaches the system.
 * The fake server answers as `script` says, and stops answering once a kill was sent that `ends` accepts:
 * any one, unless the test says that only a given signal ends it.
 */
export async function killing(run: (killed: Kill[]) => Promise<void>, fake: Fake, script: Script, ends: (signal: NodeJS.Signals | undefined) => boolean = () => true): Promise<Kill[]> {
  const real = process.kill;
  const killed: Kill[] = [];
  let dead = false;
  fake.answer((port, route, ask) => (dead ? null : script(port, route, ask)));
  process.kill = ((pid: number, signal?: NodeJS.Signals) => {
    killed.push([pid, signal]);
    if (ends(signal)) dead = true;
    return true;
  }) as typeof process.kill;
  try {
    await run(killed);
  } finally {
    process.kill = real;
  }
  return killed;
}

export function fakeLauncher(r: Rig): Fake {
  const calls: Call[] = [];
  const spawned: Spawned[] = [];
  const opened: string[] = [];
  const sleeps: number[] = [];
  const askedBefore = new Map<string, number>();
  let script: Script = () => null;

  const fetch: NonNullable<LaunchOptions["fetch"]> = async (url, init) => {
    const { port, route } = split(url);
    const key = `${port} ${route}`;
    const ask = (askedBefore.get(key) ?? 0) + 1;
    askedBefore.set(key, ask);
    calls.push({ port, route, method: init?.method ?? "GET", headers: init?.headers ?? {} });
    const answer = script(port, route, ask);
    // Nothing answers: the ask fails, as it does on a connection refused.
    if (answer === null) throw new TypeError("fetch failed");
    if (isRecord(answer) && typeof answer.httpStatus === "number") return { ok: answer.httpStatus < 400, json: async () => ({}) };
    if (isRecord(answer) && typeof answer.rawText === "string") {
      return {
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token < in JSON");
        },
      };
    }
    return { ok: true, json: async () => answer };
  };

  /** node's `spawn` as a fake: it keeps what it was given, and gives a child that is only let go, and that may say it could not start. */
  const nodeSpawn = (file: string, args: string[], options: DetachedOptions) => {
    let listener: ((error: Error) => void) | undefined;
    const one: Spawned = {
      file,
      args,
      options,
      fail: (error) => listener?.(error),
    };
    spawned.push(one);
    fake.onSpawn?.(one, options.stdio[1]);
    return {
      once: (_event: "error", given: (error: Error) => void) => {
        listener = given;
      },
      unref: () => {
        fake.letGo += 1;
      },
    };
  };

  const options = (more: Partial<LaunchOptions> = {}): LaunchOptions => ({
    ctx: r.world.ctx,
    entry: r.entry,
    fetch,
    // The launcher's own `spawn`, on the fake of node's: what it gives node is what the tests read.
    spawn: launcherSpawn(nodeSpawn, r.world.ctx.paths.log),
    open: (url) => {
      opened.push(url);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      r.world.clock.advance(ms);
      fake.onSleep?.(sleeps.length - 1);
    },
    waitMs: WAIT_MS,
    ...more,
  });

  const fake: Fake = {
    calls,
    spawned,
    letGo: 0,
    opened,
    sleeps,
    answer: (given) => {
      script = given;
      askedBefore.clear();
    },
    silence: () => {
      script = () => null;
      askedBefore.clear();
    },
    options,
    start: (more = {}) => launcherStart({ ...options(more), quiet: more.quiet ?? false }),
    stop: () => launcherStop(options()),
    probe: () => launcherProbe(options()),
  };
  return fake;
}
