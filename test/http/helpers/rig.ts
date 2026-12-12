// A company of the test's own for the server: a folder in the temporary files, a clock the test moves,
// the real queue and timers, and the server on any free port. The views a composition root gives are
// readings of the ledger here, and its actions count. Nothing reaches the machine: no model, no
// network, and the clock is the test's.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { iso } from "../../../src/core/index.ts";
import type { Ctx, SettingsSection } from "../../../src/core/index.ts";
import type { Health } from "../../../src/health/index.ts";
import { createHttp } from "../../../src/http/index.ts";
import type { HttpHandle, HttpOptions, HttpViews } from "../../../src/http/index.ts";
import { createQueue, QUEUE_SETTINGS } from "../../../src/jobs/index.ts";
import type { Queue } from "../../../src/jobs/index.ts";
import { createTimers } from "../../../src/timers/index.ts";
import type { Timers } from "../../../src/timers/index.ts";
import { createWorkerSteps, transportSettings, WORKER_SETTINGS } from "../../../src/transports/index.ts";
import type { WorkerView } from "../../../src/transports/index.ts";
import { usageSummary } from "../../../src/usage/index.ts";
import type { UsageSummary } from "../../../src/usage/index.ts";
import { json, request } from "../../core/helpers/request.ts";
import type { Answer } from "../../core/helpers/request.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

/** One role, `writer`, whose report is `company/reports/writer/<job>.md`: the ten fields of §6.5.4. */
export const ROLE: Record<string, unknown> = {
  id: "writer",
  name: "Writer",
  purpose: "Writes the report.",
  charter: null,
  defaultTask: ["Write today's report."],
  writes: [{ path: "company/reports/writer/<job>.md", shape: "A report" }],
  commands: [],
  rules: [],
  manages: [],
  scheduleDefault: { kind: "daily", time: "09:00" },
};

/** One pipeline, `brief`: a `job` stage of the writer, then an `operator` stage. */
export const PIPELINE: Record<string, unknown> = {
  pipelines: [
    {
      id: "brief",
      title: "A brief",
      stages: [
        { name: "draft", title: "Write the draft", kind: "job", role: "writer", authority: "propose", task: ["Write the draft."], reads: [], notReads: [], writes: [{ path: "company/reports/writer/<run>.md", shape: "The draft" }], commands: [], rules: [] },
        { name: "release", title: "Approve the brief", kind: "operator" },
      ],
    },
  ],
};

/** What health says of a company where nothing is wrong. */
export const HEALTH: Health = {
  status: "ok",
  findings: [],
  transport: null,
  transports: [],
  queue: { ready: 0, leased: 0, parked: 0, oldestReady: null },
  workers: { known: 0, lastVisitAt: null },
  runs: { queued: 0, running: 0, waiting: 0 },
  timers: { due: 0, errored: 0 },
};

const NO_USAGE: UsageSummary = {
  attempts: 0,
  promptChars: 0,
  wallMs: 0,
  byOutcome: { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 0 },
  reported: { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null },
  byRole: [],
  byWorker: [],
  byDay: [],
  byModel: [],
};

/** Views that read nothing of the ledger: for a test that starts a server of its own beside the rig's. */
export const NO_VIEWS: HttpViews = {
  health: () => HEALTH,
  transport: () => ({ id: "bridge", running: [], lastExit: null, lastError: null }),
  transports: () => [{ id: "bridge", running: [], lastExit: null, lastError: null }],
  workers: () => [],
  usage: () => NO_USAGE,
};

export interface RigOptions {
  world?: WorldOptions;
  /** What the server is given beyond the queue and the timers. A key here replaces the default whole; a view alone may be replaced. */
  http?: Partial<Omit<HttpOptions, "queue" | "timers" | "views">> & { views?: Partial<HttpViews> };
}

export interface Rig {
  world: World;
  ctx: Ctx;
  queue: Queue;
  timers: Timers;
  handle: HttpHandle;
  /** The kernel's three settings sections, in the order of §6.23. */
  sections: SettingsSection[];
  /** A GET; the Host is the server's own unless the headers give one. */
  get(path: string, headers?: Record<string, string>): Promise<Answer>;
  /** A POST with the token in the header the company names; a token of null sends none. */
  post(path: string, body?: unknown, token?: string | null, headers?: Record<string, string>): Promise<Answer>;
  /** What a `createHttp` of a test needs on this company beyond the queue and the timers, with nothing on the page. */
  bare(overrides?: Partial<HttpOptions>): HttpOptions;
  /** A server a test starts on this company is closed before the company is. */
  owns(closer: () => Promise<void>): void;
  /** The workers the ledger knows. */
  workers(): WorkerView[];
  /** The moment of the clock, as the ledger keeps it. */
  at(): string;
  wakes(): number;
  stops(): number;
  /** How many POSTs the rig sent that were answered 200. */
  posts(): number;
  /** What the test's own process wrote with console.error since the rig was made. */
  said(): string[];
  /** Closes the server, then the company, then removes its folder. A second call does nothing. */
  close(): Promise<void>;
}

/** Makes a company with a role and a pipeline, and a server on any free port. `server.port` is 0: no test asks a port of the machine. */
export async function rig(t: TestContext, options: RigOptions = {}): Promise<Rig> {
  const world = makeWorld({ roles: { roles: [ROLE] }, pipelines: PIPELINE, ...options.world, company: { server: { port: 0 }, ...options.world?.company } });
  const { ctx } = world;
  const queue = createQueue(ctx);
  const timers = createTimers(ctx);
  const sections = [transportSettings(() => true), QUEUE_SETTINGS, WORKER_SETTINGS];
  const counted = { wakes: 0, stops: 0, posted: 0 };
  /** The views as the composition root gives them: readings of this ledger. */
  const viewsOf = (): HttpViews => ({
    health: () => HEALTH,
    transport: () => ({ id: "bridge", running: [], lastExit: null, lastError: null }),
    transports: () => [{ id: "bridge", running: [], lastExit: null, lastError: null }],
    workers: () => createWorkerSteps(ctx, queue).list(),
    usage: (filter) => usageSummary(ctx, filter),
  });
  const said: string[] = [];
  const was = console.error;
  console.error = (line: string) => {
    said.push(String(line));
  };
  t.after(() => {
    console.error = was;
  });
  const bare = (overrides: Partial<HttpOptions> = {}): HttpOptions => ({
    queue,
    timers,
    routes: [],
    cards: [],
    slices: [],
    settingsSections: sections,
    views: viewsOf(),
    actions: {
      wake: () => {
        counted.wakes += 1;
      },
      stop: () => {
        counted.stops += 1;
      },
    },
    // Short intervals: a look and a ping come in well under a second, and a test waits for neither.
    port: 0,
    lookMs: 20,
    pingMs: 80,
    ...overrides,
  });
  let handle: HttpHandle;
  try {
    const { views, ...rest } = options.http ?? {};
    handle = await createHttp(ctx, bare({ ...rest, views: { ...viewsOf(), ...views } }));
  } catch (error) {
    // A server that was refused leaves its company closed: Windows removes no ledger that is open.
    await world.close();
    throw error;
  }
  /** What a test started on this company; closed before the company is. */
  const owned: (() => Promise<void>)[] = [];
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    closing = (async () => {
      await handle.close();
      for (const closer of owned.reverse()) await closer();
      await world.close();
    })();
    return closing;
  };
  t.after(close);
  return {
    world,
    ctx,
    queue,
    timers,
    handle,
    sections,
    get: (path, headers = {}) => request(handle.port, "GET", path, { headers }),
    post: async (path, body, token = handle.token, headers = {}) => {
      const incoming = await request(handle.port, "POST", path, { body, headers: token === null ? headers : { ...headers, [ctx.company.tokenHeader]: token } });
      if (incoming.status === 200) counted.posted += 1;
      return incoming;
    },
    bare,
    owns: (closer) => owned.push(closer),
    workers: () => createWorkerSteps(ctx, queue).list(),
    at: () => iso(ctx.clock()),
    wakes: () => counted.wakes,
    stops: () => counted.stops,
    posts: () => counted.posted,
    said: () => said,
    close,
  };
}

/** The body of an error: one JSON object with `ok: false` and the message. */
export function failure(answer: Answer): { ok: false; error: string } {
  return json(answer) as { ok: false; error: string };
}

/** The body of an ok answer, with the shape the test expects of it. */
export function answer<T extends object>(incoming: Answer): T & { ok: true } {
  return json(incoming) as T & { ok: true };
}

/**
 * What a `createHttp` on the rig's company refused with. One that starts where the test says it must
 * not is closed at once: an open server would hold the test for ever, and the assertion names it.
 */
export async function refused(r: Rig, options: Partial<HttpOptions>, what: string): Promise<unknown> {
  let started: HttpHandle | undefined;
  try {
    started = await createHttp(r.ctx, r.bare(options));
  } catch (error) {
    return error;
  }
  await started.close();
  return assert.fail(`${what}: the server started, and nothing refused it`);
}
