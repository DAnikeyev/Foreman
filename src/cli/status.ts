// What the operator reads to know how the company is: `status`, `doctor`, `usage` and `events`.
//
// Health is one function (§6.20), and a command gives it what it cannot read itself. No server runs
// in a command: nothing is followed here and no transport reports. What the company's modules add
// comes through the wiring, and what answered on the port comes from the launcher's probe: a command
// never asks a port on its own, so a company whose port is 0 is never asked for another (§6.21).
import { ConfigError, eventsBefore, isRecord, loadCompany, queryOne, readSettings, recentEvents } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { HEALTH_CODES, assessHealth, serverFinding } from "../health/index.ts";
import type { ConfigReader, Finding, Health, HealthInput } from "../health/index.ts";
import { QUEUE_SETTINGS } from "../jobs/index.ts";
import { DEFAULT_STALE_MS, loadPipelines } from "../pipeline/index.ts";
import { createRoles } from "../roles/index.ts";
import { loadTransports, readWakeCommand, transportSettings, WORKER_SETTINGS } from "../transports/index.ts";
import { usageSummary } from "../usage/index.ts";
import { noMore, whole } from "./args.ts";
import type { Handler, Scope } from "./run.ts";

/** The transport that is built in: the one registered when nothing is wired. */
const BRIDGE = "bridge";

/** The config files of the doctor, each read by the area that owns it (§7.11). A file that is wrong is the finding `config.invalid`, never a throw. */
const CONFIGS: readonly ConfigReader[] = [
  {
    file: "company/config/company.json",
    read: (ctx) => {
      const company = loadCompany(ctx.root);
      // The one command of the file that Foreman starts itself, by the rules of every command line, as the app reads it (§6.12): what would refuse a start is a finding here, before one is asked for.
      if (company.commands.wake !== undefined) readWakeCommand(company.commands.wake);
    },
  },
  {
    file: "company/config/roles.json",
    read: (ctx) => {
      createRoles(ctx).list();
    },
  },
  {
    file: "company/config/pipeline.json",
    read: (ctx) => {
      loadPipelines(ctx);
    },
  },
  {
    file: "company/config/transports.json",
    read: (ctx) => {
      loadTransports(ctx);
    },
  },
];

/** Where a code stands in the table of §6.20: after every one of the kernel's when it is none of them. */
function rankOf(code: string): number {
  const at = HEALTH_CODES.findIndex((one) => one.code === code);
  return at === -1 ? HEALTH_CODES.length : at;
}

/** The finding of the probe among those of the kernel, in the order of the codes; the modules' stand after, as they did. */
function withServer(findings: readonly Finding[], server: Finding | null): Finding[] {
  if (server === null) return [...findings];
  const modules = findings.filter((one) => rankOf(one.code) >= HEALTH_CODES.length);
  const kernel = findings.filter((one) => rankOf(one.code) < HEALTH_CODES.length);
  return [...kernel, server].sort((a, b) => rankOf(a.code) - rankOf(b.code)).concat(modules);
}

interface HealthOf {
  findings: Finding[];
  status: Health["status"];
  /** Whether the server of this company answered the probe. */
  running: boolean;
  /** The port that was asked, or null when there was none to ask. */
  port: number | null;
  /** What the server said of itself, when it answered. */
  app: Record<string, unknown> | null;
}

interface Probe {
  /** The port that was asked, or null when there was none to ask. */
  port: number | null;
  /** The JSON that answered `/api/health`, or null when nothing did. */
  answer: unknown;
}

/**
 * The launcher's probe of the port (§6.21): what `status`, `doctor` and a command that changes a
 * setting read. A command never asks a port on its own: the launcher asks that of the company file,
 * or that of `server.json` when the file says 0, or no port when there is none to ask.
 */
async function probeOf(scope: Scope): Promise<Probe> {
  const { root, deps } = scope;
  return deps?.launcher === undefined ? { port: null, answer: null } : deps.launcher.probe(root);
}

/** Whether the server of this company answers the probe: nothing answers, or another program or another company's server answers, says no. */
function answers(ctx: Ctx, probe: Probe): boolean {
  // A port of null means there was none to ask: no finding of the server is made then.
  return typeof probe.port === "number" && probe.answer != null && serverFinding(ctx, probe.port, probe.answer) === null;
}

/** Whether the server of this company answers now (§6.21): what a command that changes a setting needs to know, for what a server outlives. */
export async function serverAnswers(scope: Scope): Promise<boolean> {
  return answers(scope.ctx, await probeOf(scope));
}

/** Health as a command reads it: the ledger, the config files, the checks of the modules and the one probe of the port. */
async function healthOf(scope: Scope): Promise<HealthOf> {
  const { ctx } = scope;
  const extensions = await scope.extensions();
  const registered = extensions?.transportIds() ?? [BRIDGE];

  // What health takes from the settings (§6.23): the bound of a worker's absence, and which transport is in force.
  let idleMinutes = Number(WORKER_SETTINGS.fields.find((one) => one.key === "idleMinutes")?.default);
  let transportId: string | null = null;
  const stored: ConfigReader[] = [];
  try {
    const settings = readSettings(ctx.ledger, [transportSettings(() => true), QUEUE_SETTINGS, WORKER_SETTINGS]);
    idleMinutes = Number(settings.worker.idleMinutes);
    transportId = String(settings.transport.id);
  } catch (error) {
    // A stored value that is wrong is read as no value, and said as a wrong file is: the finding carries the message that says how to right it.
    if (!(error instanceof ConfigError)) throw error;
    stored.push({ file: "the settings of the ledger", read: () => { throw error; } });
  }

  const input: HealthInput = {
    idleMinutes,
    transportId,
    registeredTransports: registered,
    transport: null,
    following: [],
    validated: extensions?.validatedRoles() ?? [],
    configs: [...CONFIGS, ...stored],
    staleMs: DEFAULT_STALE_MS,
  };
  const health = assessHealth(ctx, input, extensions?.healthChecks());

  const probe = await probeOf(scope);
  // A port of null means there was none to ask: no finding of the server is made then.
  const server = typeof probe.port === "number" ? serverFinding(ctx, probe.port, probe.answer) : null;
  const running = answers(ctx, probe);
  const app = running && isRecord(probe.answer) && isRecord(probe.answer.app) ? probe.answer.app : null;
  const status = server?.severity === "problem" ? "problem" : server?.severity === "warning" && health.status === "ok" ? "warning" : health.status;
  return { findings: withServer(health.findings, server), status, running, port: typeof probe.port === "number" ? probe.port : null, app };
}

/** What waits in the jobs and the runs, counted on the ledger: what a command can read with or without a server. */
function countsOf(ctx: Ctx): Record<string, unknown> {
  const of = (table: "jobs" | "runs", status: string): number =>
    Number(queryOne(ctx.ledger, `SELECT COUNT(*) AS n FROM ${table} WHERE status = ?`, [status])?.n ?? 0);
  return {
    queued: of("jobs", "queued"),
    parked: of("jobs", "parked"),
    leased: of("jobs", "leased"),
    open: of("jobs", "open"),
    runs: { queued: of("runs", "queued"), running: of("runs", "running"), waiting: of("runs", "waiting") },
  };
}

export const statusCommands: Readonly<Record<string, Handler>> = {
  status: async (scope, args) => {
    noMore(args, 0);
    const health = await healthOf(scope);
    const count = (severity: string): number => health.findings.filter((one) => one.severity === severity).length;
    return {
      ok: true,
      running: health.running,
      // The address of the page (§6.21), wherever a line has it.
      address: health.running ? `http://127.0.0.1:${health.port}` : null,
      app: health.app,
      counts: countsOf(scope.ctx),
      health: { status: health.status, problems: count("problem"), warnings: count("warning") },
    };
  },

  doctor: async (scope, args) => {
    noMore(args, 0);
    const health = await healthOf(scope);
    // The one line that says ok false without being the error line: nothing went wrong with the command (§6.18). A problem makes the exit code 1 (D46).
    return { ok: health.status !== "problem", status: health.status, findings: health.findings };
  },

  usage: (scope, args) => {
    noMore(args, 0);
    return {
      ok: true,
      usage: usageSummary(scope.ctx, { days: whole(args, "--days"), jobId: args.values["--job"], role: args.values["--role"], worker: args.values["--worker"] }),
    };
  },

  events: (scope, args) => {
    noMore(args, 0);
    const before = whole(args, "--before", 1);
    const limit = whole(args, "--limit", 1);
    return { ok: true, events: before === undefined ? recentEvents(scope.ctx.ledger, limit) : eventsBefore(scope.ctx.ledger, before, limit) };
  },
};
