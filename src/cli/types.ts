import type { HealthCheck } from "../health/index.ts";
import type { SettingsSection } from "../core/index.ts";
import type { ValidatorRegistry } from "../jobs/index.ts";
import type { ReportSectionHandler } from "../roles/index.ts";
import type { RunStatus } from "../pipeline/index.ts";
import type { ReportedSum } from "../usage/index.ts";

/** What the composition root gives the commands that need every area: `src/app/wiring.ts`, handed on by `src/cli/wiring.ts` (§7.11). Each function takes the root of the company as `runCli` resolved it (§6.18). */
export interface CliDeps {
  /** What `serve` runs on the company at `root` (§7.13). It prints nothing. It resolves when the server listens; `done` resolves when the server has stopped. */
  serve?(root: string, options?: { port?: number }): Promise<{ address: string; port: number; pid: number; done: Promise<void> }>;
  launcher?: {
    /** §6.21, on the company at `root`. Each prints nothing: the line is the command's. */
    start(root: string, options: { quiet: boolean }): Promise<LaunchResult>;
    stop(root: string): Promise<LaunchResult>;
    /** What a probe of the port gave (§6.21), on the company at `root`: the port asked, or null when there was none to ask, and the JSON that answered `/api/health`, or null when nothing did. */
    probe(root: string): Promise<{ port: number | null; answer: unknown }>;
  };
  /** What the company at `root` adds through its modules, and the transports that are registered there (§7.13). Not there when nothing is wired. Never null: a company without a module gives empty lists. Rejects as `openApp` does. */
  extensions?(root: string): Promise<Extensions>;
}

export interface LaunchResult {
  ok: boolean;
  [key: string]: unknown;
}

/** What only the composition root knows: the registrations of the company's modules, and the transports that are registered. With no company module `settingsSections`, `healthChecks`, `validatedRoles` and `reportHandlers` are empty, and `validators` knows no role. */
export interface Extensions {
  /** The sections of the company's modules alone, in the order of their registration. */
  settingsSections(): SettingsSection[];
  /** The health checks of the company's modules, in the order of their registration. */
  healthChecks(): HealthCheck[];
  /** The ids of every transport that is registered, `bridge` first (§6.20): those of `transports.json` are there with or without a company module. */
  transportIds(): string[];
  /** The roles that have a validator of their own. */
  validatedRoles(): string[];
  /** The validators of the roles (§6.8) as the company's modules registered them; one that knows no role when no module registers one. */
  validators(): ValidatorRegistry;
  /** The handlers of report sections (§6.9) as the company's modules registered them, in their order; empty when no module registers one. */
  reportHandlers(): ReportSectionHandler[];
}

/** Where a command writes: stdout for the one line, stderr for diagnostics. */
export interface CliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface CommandDef {
  name: string;
  usage: string;
  about: string;
}

/** What a digest says of one to-do that waits for the operator. */
export interface DigestTodo {
  id: string;
  title: string;
  /** When it was opened. */
  since: string;
}

/** What a digest says of one run that waits for the operator at a gate. */
export interface DigestWaiting {
  id: string;
  pipeline: string;
  /** When the stage it waits at began, as the Runs card says it (§6.3.8). */
  since: string;
}

/** What a digest says of one job that failed in the time named. */
export interface DigestFailure {
  id: string;
  title: string;
  /** Null is a job without a role. */
  role: string | null;
  attempts: number;
  /** When it failed. */
  at: string;
  /** Its last error, as the ledger keeps it. */
  error: string;
}

/** What a digest says of one run that failed, or that the operator rejected, in the time named. */
export interface DigestRunFailure {
  id: string;
  pipeline: string;
  status: "failed" | "rejected";
  /** When it ended. */
  at: string;
  error: string;
}

/** What a digest says of one timer that is due: on, and its moment come. */
export interface DigestTimer {
  id: string;
  title: string;
  /** The moment that was to fire it. */
  dueAt: string;
}

/** What was measured of one role. */
export interface DigestMeasured {
  role: string;
  attempts: number;
  promptChars: number;
  wallMs: number;
}

/** What the workers of one role reported; a role whose workers reported nothing is not in the list. */
export interface DigestReported extends ReportedSum {
  role: string;
}

/** The usage of the time named: what the kernel measured and what the workers reported, apart, each in all and by role; and how many attempts ended each way. */
export interface DigestUsage {
  measured: { attempts: number; promptChars: number; wallMs: number; byRole: DigestMeasured[] };
  reported: ReportedSum & { byRole: DigestReported[] };
  /** Every outcome, at zero where none is: a reader never meets a count that is missing. */
  byOutcome: Record<string, number>;
}

/**
 * The company at a moment, for the last `hours`: what `foreman digest` prints, and what the Digest card
 * draws from the same function (§6.18, §6.15).
 */
export interface Digest {
  /** The moment the digest was made, as the ledger keeps it. */
  at: string;
  /** Where the time named begins. */
  since: string;
  hours: number;
  /** The jobs that wait, by role: `queued` for a worker (one in a backoff among them), `leased` with one, `parked` by the operator. A role with none is not named. */
  jobs: { queued: Record<string, number>; leased: Record<string, number>; parked: Record<string, number> };
  /** What waits for the operator: the to-dos that are open and the runs at a gate, the oldest first, at most ten each; and how many there are in all. */
  forYou: { todos: DigestTodo[]; runs: DigestWaiting[]; todosInAll: number; runsInAll: number };
  /** What failed in the time named, each with its last error: the newest first, at most twenty each; and how many there are. */
  failed: { jobs: DigestFailure[]; runs: DigestRunFailure[]; jobsInAll: number; runsInAll: number };
  /** Every run, by status: a status with none says zero. */
  runs: Record<RunStatus, number>;
  /** The timers that are on and whose moment has come, the most overdue first, at most twenty. */
  timers: DigestTimer[];
  /** How many timers are due, where the list holds its most. */
  timersInAll: number;
  usage: DigestUsage;
}
