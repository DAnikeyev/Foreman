import type { Ctx } from "../core/index.ts";
import type { Job } from "../jobs/index.ts";

export type Severity = "problem" | "warning" | "info";

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  fix: string;
}

/** What health needs to know of the transport in force. A transport's `TransportState` is one. */
export interface TransportReport {
  id: string;
  lastExit: { jobId: string; code: number | null; at: string; tail: string } | null;
  lastError: string | null;
}

/** One transport the server here runs, and the roles whose jobs it serves (§6.12). */
export interface TransportRun extends TransportReport {
  /** Whether it is the one in force: the first of the transports the server here runs. */
  inForce: boolean;
  /** The roles whose jobs it serves, in the order of `roles.json`: those that name it and, for the one in force, those that name none. */
  roles: string[];
}

export interface Health {
  /** "problem" with a problem, else "warning" with a warning, else "ok". */
  status: "ok" | "warning" | "problem";
  /** The problems first, then the warnings, then the informations; in the order of the codes. */
  findings: Finding[];
  /** The transport in force; null when no server runs here. */
  transport: TransportReport | null;
  /** Every transport the server here runs, the one in force first; empty when no server runs here. */
  transports: TransportRun[];
  queue: {
    ready: number;
    leased: number;
    parked: number;
    oldestReady: { id: string; title: string; waitedMinutes: number } | null;
  };
  workers: { known: number; lastVisitAt: string | null };
  runs: { queued: number; running: number; waiting: number };
  timers: { due: number; errored: number };
}

/** A config file health reads: `read` throws ConfigError when the file is wrong. */
export interface ConfigReader {
  /** The path as a message shows it. */
  file: string;
  read(ctx: Ctx): void;
}

export interface HealthInput {
  /** `worker.idleMinutes` of the settings. */
  idleMinutes: number;
  /** The id of the transport in force (`transport.id` of the settings); null when there is none. */
  transportId: string | null;
  /** The ids of every transport that is registered, `bridge` first. */
  registeredTransports: string[];
  /** The state of the transport in force; null when no server runs here. */
  transport: TransportReport | null;
  /**
   * §6.12: every transport the server here runs, the one in force first. Undefined when no server
   * runs here, and then nothing is said of a transport nobody started.
   */
  transports?: readonly TransportReport[];
  /** The ids of the runs the server here follows: their owner is alive. */
  following: string[];
  /** The roles that have a validator of their own. */
  validated: string[];
  /** The config files to read (§6.20). */
  configs: ConfigReader[];
  /** How old a heartbeat makes the owner of a run gone (§6.3.5): the `staleMs` of the engine. */
  staleMs: number;
  /** Whether a pid is alive: `process.kill(pid, 0)` unless a test gives a fake. */
  alive?: (pid: number) => boolean;
}

/** What a module adds to health (§6.15). */
export interface HealthCheck {
  /** Unique among the checks, and never one of the kernel's. */
  code: string;
  severity: Severity;
  /** The message and the fix of a finding, for each thing that is wrong. */
  run(ctx: Ctx): { message: string; fix: string }[];
}

export interface HealthSweep {
  /** §6.20: ends the leases that ran out (`queue.expire()`), then opens the to-do when nobody came. Returns the to-do, or undefined. */
  sweep(): Job | undefined;
  /** Calls `sweep` at once and then every `intervalMs` (30000 unless given). Returns what stops it. */
  start(intervalMs?: number): () => void;
}
