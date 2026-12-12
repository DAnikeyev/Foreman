import type { Clock, CompanyConfig, Ctx, SettingsSection } from "../core/index.ts";
import type { Engine } from "../pipeline/index.ts";
import type { Module, ModuleRegistry } from "../modules/index.ts";
import type { Queue, ValidatorRegistry } from "../jobs/index.ts";
import type { Roles } from "../roles/index.ts";
import type { Timers } from "../timers/index.ts";
import type { TransportRegistry, WakeWorker } from "../transports/index.ts";

export interface AppOptions {
  clock?: Clock;
  /** `process.pid` unless given. */
  pid?: number;
  /** What children get: `process.env` unless given. */
  env?: NodeJS.ProcessEnv;
  /** Modules given here are registered before those of the company file. A test gives fakes. */
  modules?: Module[];
  /** 1000 unless given: the look of the engine. */
  lookMs?: number;
  /** 10000 unless given. */
  heartbeatMs?: number;
  /** 600000 unless given. */
  staleMs?: number;
  /** Whether a pid is alive; a test gives a fake. */
  alive?: (pid: number) => boolean;
}

export interface App {
  readonly ctx: Ctx;
  readonly company: CompanyConfig;
  /** What children get: the `env` of the options, `process.env` unless given. */
  readonly env: NodeJS.ProcessEnv;
  queue: Queue;
  /** The registry of the validators (§6.8): `roles()` says which roles have one of their own. */
  validators: ValidatorRegistry;
  timers: Timers;
  roles: Roles;
  engine: Engine;
  /** Every transport: `bridge`, then one for each entry of `transports.json`. */
  transports: TransportRegistry;
  /** Runs the wake command of the company for a job (§6.12); null when the company gives none. */
  wakeWorker: WakeWorker | null;
  modules: ModuleRegistry;
  /** The kernel's sections and the modules'. */
  settingsSections(): SettingsSection[];
  /** The runs this process follows (§6.20). */
  following(): string[];
  /** Stops what runs, closes the ledger. A second call does nothing. */
  close(): Promise<void>;
}

export interface ServeOptions {
  port?: number;
  token?: string;
  /** 500 unless given. */
  lookMs?: number;
  /** 15000 unless given. */
  pingMs?: number;
}

export interface ServeHandle {
  url: string;
  port: number;
  token: string;
  pid: number;
  /** The transport in force. */
  transport: string;
  stop(): Promise<void>;
}

export interface LaunchOptions {
  ctx: Ctx;
  /** The command line's own entry file, absolute. */
  entry: string;
  /** node:child_process `spawn`, detached and hidden, unless a test gives a fake. */
  spawn?: (file: string, args: string[], options: { cwd: string; logFd: number }) => { unref(): void };
  /** `fetch` with 1.5 s, unless a test gives a fake. */
  fetch?: (url: string, init?: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  /** Opens the page in the browser, unless a test gives a fake. */
  open?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** 20000 unless given: how long `start` waits for the server. */
  waitMs?: number;
}
