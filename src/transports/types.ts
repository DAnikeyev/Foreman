import type { Ctx } from "../core/index.ts";
import type { JobHandout, Queue } from "../jobs/index.ts";

export interface TransportState {
  id: string;
  running: { jobId: string; attempt: number; pid: number | null; startedAt: string }[];
  lastExit: { jobId: string; code: number | null; at: string; tail: string } | null;
  lastError: string | null;
}

/** What a child looks like to a transport: node:child_process `ChildProcess` is one, and so is a test's fake. */
export interface SpawnedChild {
  readonly pid: number | null;
  /** Resolves when the child is gone — and, where a stop left behind what the child started, when that is ended too. `code` is null when it was stopped. */
  readonly exited: Promise<{ code: number | null }>;
  /** Stops it, with everything it started of its own (§6.12). */
  kill(): void;
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Always true: the transport passes it, so that a child has no window, and a fake sees it. */
  windowsHide: true;
  /** Always false: the transport passes it, so that no shell reads the arguments. */
  shell: false;
}

/** node:child_process `spawn` unless a test gives a fake. It is called with `windowsHide: true` and `shell: false`, whatever it is. */
export type Spawner = (file: string, args: string[], options: SpawnOptions) => SpawnedChild;

/** What a headless transport leases by role when several run (§6.12), as the composition root says at every look: the roles whose jobs it takes, or those whose jobs it leaves to another. Neither: every job. */
export interface TransportServing {
  roles?: readonly string[];
  exceptRoles?: readonly string[];
}

export interface TransportDeps {
  ctx: Ctx;
  queue: Queue;
  /** node:child_process `spawn` unless a test gives a fake. */
  spawn?: Spawner;
  /** What a child is given beside the `env` of its transport: `process.env` unless the composition root gives one. */
  env?: NodeJS.ProcessEnv;
  /** A sleep a test makes at once; `setTimeout` unless given. */
  sleep?(ms: number): Promise<void>;
  /** 1000 unless given. */
  lookMs?: number;
  /** 10000 unless given: a child is stopped this long before the lease ends. */
  marginMs?: number;
  /** The transport's log; stderr unless given. */
  log?(line: string): void;
  /** §6.12: what it leases by role, asked at every look — the roles may have changed since the last. Left out: every job. */
  serving?(): TransportServing;
}

export interface TransportHandle {
  readonly id: string;
  state(): TransportState;
  /** Stops every child, with everything each started, ends its attempt, and resolves when none is left. */
  stop(): Promise<void>;
}

export interface TransportDefinition {
  /** ^[a-z][a-z0-9-]*$ */
  id: string;
  title: string;
  start(deps: TransportDeps): TransportHandle;
}

export interface TransportRegistry {
  /** Throws ConfigError for an id twice and for an id of the wrong shape. */
  add(definition: TransportDefinition): void;
  get(id: string): TransportDefinition | undefined;
  ids(): string[];
}

/** One entry of transports.json (§6.5.6). */
export interface HeadlessConfig {
  id: string;
  title: string;
  command: string[];
  concurrency: number;
  cwd: string;
  env: Record<string, string>;
}

export interface WorkerOptions {
  /** The worker's name. */
  as: string;
  role?: string;
  maxJobs?: number;
  maxMinutes?: number;
}

export type WorkerStopReason = "stopped-by-operator" | "sitting-limit" | "queue-empty";
export type WorkerStep =
  | { ok: true; stop: false; job: JobHandout }
  | { ok: true; stop: true; reason: WorkerStopReason };

export interface WorkerView {
  name: string;
  lastVisitAt: string | null;
  sitting: { startedAt: string; jobsTaken: number } | null;
  /** The ids of the jobs the name holds. */
  holding: string[];
}

export interface WorkerSteps {
  /** §6.13. One transaction. Throws Refusal (400) when `as` is empty. */
  step(options: WorkerOptions): WorkerStep;
  /** Sets the stop flag of one worker, or of every worker the ledger knows. Returns their names. */
  stop(name?: string): string[];
  /** Notes a visit of a worker (§6.13): what `tick next`, `POST /api/jobs/next` and `POST /api/jobs/{id}/lease` call before they lease. Opens no sitting. Throws Refusal (400) when `as` is empty. */
  visit(as: string): void;
  list(): WorkerView[];
}

/** What waking says of what it started. */
export interface Woken {
  /** Of the process the command started; null when the system gave none. */
  pid: number | null;
}

/**
 * Runs the wake command of the company once for the job `id`. Throws Refusal (404, 409); ConfigError
 * where the program cannot be started and the fault is the command's; ForemanError (`wake.failed`) for
 * any other start that failed. Nothing of the log is thrown once the command was started.
 */
export type WakeWorker = (id: string) => Promise<Woken>;

/** What the started command looks like: node:child_process `ChildProcess` is one, and so is a test's fake. */
export interface Woke {
  readonly pid: number | null;
  /** Resolves with the code the command ended with — null where it was stopped, for the system gives none; rejects when it could not be started. */
  readonly exited: Promise<{ code: number | null }>;
}

/** How the command is started, whatever starts it: with no window and no shell, detached, and with nothing piped — so that the process which started it is free to end. */
export interface WokeOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  windowsHide: true;
  shell: false;
  detached: true;
  stdio: "ignore";
}

/** node:child_process `spawn` unless a test gives a fake. It is called with no shell and no window, and detached. */
export type Waker = (file: string, args: string[], options: WokeOptions) => Woke;

/** What the wake may be given by a test. Left out, both are the machine's own. */
export interface WakeOptions {
  /** node:child_process `spawn` unless a test gives a fake. */
  spawn?: Waker;
  /** A wait of one tick, by default: the answer of a wake waits for it, in which a program that cannot be started is said. */
  tick?(): Promise<void>;
}
