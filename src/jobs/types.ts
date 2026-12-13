import type { Dir } from "node:fs";
import type { Ctx } from "../core/index.ts";

export type JobKind = "tick" | "task" | "todo";
export type JobStatus = "queued" | "leased" | "done" | "failed" | "cancelled" | "open" | "parked";
/** What queued the job, or opened the to-do. */
export type JobOrigin = "pipeline" | "timer" | "operator" | "role" | "report" | "health";
/** How an attempt ended. */
export type AttemptOutcome = "running" | "done" | "failed" | "lease-expired" | "cancelled";

/** A refusal a report met while an attempt ran: when, and the message the worker got. */
export interface RefusalNote {
  at: string;
  message: string;
}

/** What the row of an attempt keeps of the refusals its report met (§6.11, D100): how many in all, and the last ones. */
export interface AttemptRefusals {
  /** How many the report met, those kept and those that went before them. */
  all: number;
  /** At most twenty, the oldest first. */
  last: RefusalNote[];
}

/** One attempt of a job as the areas read it: who took it, when, how long it ran, how it ended, and what its report was refused by. */
export interface AttemptRow {
  attempt: number;
  worker: string;
  startedAt: string;
  /** Null while it runs. */
  endedAt: string | null;
  /** Null while it runs. */
  wallMs: number | null;
  outcome: AttemptOutcome;
  error: string | null;
  refusals: AttemptRefusals;
}

export interface WrittenFile {
  /** Relative to the root, forward slashes. */
  path: string;
  shape: string;
}

export interface JobResult {
  /** The file that was accepted. */
  file: string;
  bytes: number;
  /** The to-dos the report opened. */
  todos: string[];
}

/**
 * What a worker reports of its own usage with its report (§6.11): numbers its harness counted, and nothing the kernel
 * measured. Whether they are true is the worker's to answer for, as the report is: the shape alone is checked.
 */
export interface ReportedUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Null where the worker reported none. */
  cachedTokens: number | null;
  reasoningTokens: number | null;
  /** In United States dollars, as the worker's harness prints it: an estimate, and not a bill. */
  costUsd: number | null;
}

export interface Job {
  id: string;
  kind: JobKind;
  status: JobStatus;
  /** Null for a to-do. */
  role: string | null;
  title: string;
  /** The whole prompt. Null for a to-do. */
  prompt: string | null;
  /** `prompt.length`. Null for a to-do. */
  promptChars: number | null;
  /** The lines the job asks. */
  task: string[];
  /** Relative paths, forward slashes: the report first. */
  writes: string[];
  origin: JobOrigin;
  /** Of a delegated task: the manager's task. Of a to-do: the job it came from. */
  parentId: string | null;
  /** Of a tick. */
  runId: string | null;
  stage: string | null;
  onceKey: string | null;
  createdAt: string;
  /** Not before this moment. Null for a to-do and for a parked job. */
  availableAt: string | null;
  leaseUntil: string | null;
  leasedBy: string | null;
  attempts: number;
  maxAttempts: number;
  doneAt: string | null;
  result: JobResult | null;
  error: string | null;
  note: string | null;
  cancelRequested: boolean;
}

/** A job as a list shows it. */
export type JobView = Omit<Job, "prompt" | "task">;
/** A job as a worker is handed it: whole, without its result. */
export type JobHandout = Omit<Job, "result">;
export interface WrittenText {
  path: string;
  text: string;
}

export interface EnqueueInput {
  /** From `nextId(ctx, "job")`. */
  id: string;
  kind: "tick" | "task";
  role: string;
  /** One line; cut to 200 characters. */
  title: string;
  prompt: string;
  task: string[];
  /** At least one; each path a plain relative path. */
  writes: WrittenFile[];
  origin: JobOrigin;
  parentId?: string | null;
  runId?: string | null;
  stage?: string | null;
  onceKey?: string | null;
}

export interface TodoInput {
  /** Cut to 200 characters. */
  title: string;
  /** The lines the operator is asked (§6.1). Left out: the title is its one line. */
  task?: string[];
  origin: JobOrigin;
  note?: string | null;
  parentId?: string | null;
  /** Makes the to-do once for ever (§6.2.11). */
  onceKey?: string | null;
}

export interface LeaseOptions {
  /** The worker's name. */
  worker: string;
  role?: string;
  kind?: "tick" | "task";
  /** §6.12: only the jobs of these roles. An empty list leases nothing. */
  roles?: readonly string[];
  /** §6.12: no job of these roles. */
  exceptRoles?: readonly string[];
}

export interface JobFilter {
  status?: JobStatus | JobStatus[];
  kind?: JobKind | JobKind[];
  role?: string;
  runId?: string;
  parentId?: string;
  /** 200 unless given. */
  limit?: number;
}

export interface QueueLimits {
  attempts: number;
  leaseMinutes: number;
  backoffMinutes: number[];
  /** §6.2.4: the most jobs one `leaseMany` leases. */
  batchMax: number;
}

/** Checks what a job wrote. Returns what is wrong, one line each, naming the file; an empty list accepts. */
export type Validator = (input: ValidateInput) => string[] | Promise<string[]>;
export interface ValidateInput {
  ctx: Ctx;
  job: Job;
  /** Every file the job was to write, the report first. All exist and are not empty. */
  files: WrittenText[];
}
export interface ValidatorRegistry {
  set(role: string, validate: Validator): void;
  get(role: string): Validator | undefined;
  roles(): string[];
}

/** Runs inside the transaction that accepts a job, after the validators. It may write rows and open to-dos; it refuses by throwing Refusal. */
export type AcceptStep = (input: AcceptInput) => void;
export interface AcceptInput {
  ctx: Ctx;
  job: Job;
  files: WrittenText[];
  /** `result.todos` grows with what the step opens. */
  result: JobResult;
  openTodo(input: TodoInput): Job;
}

export interface QueueOptions {
  validators?: ValidatorRegistry;
  acceptSteps?: AcceptStep[];
  /** The limits in force; `DEFAULT_QUEUE_LIMITS` unless given. */
  limits?: () => QueueLimits;
  /** Whether the write-set check is on at the report (§6.2.8): what the caller reads from the settings, else on. */
  checkWrites?: () => boolean;
}

export interface Queue {
  /** J1. One transaction. Throws Refusal (400). */
  enqueue(input: EnqueueInput): Job;
  get(id: string): Job | undefined;
  /** §6.19: the open ones first in the order of the board, then the ended, newest first. */
  list(filter?: JobFilter): JobView[];
  /** §6.2.4. One transaction. Null when nothing is ready. */
  leaseNext(options: LeaseOptions): Job | null;
  /** §6.2.4. Up to `count` jobs, each the one `leaseNext` would take then, in one transaction: all of them or none. Throws Refusal (400) for a count outside 1 to `queue.batchMax`. */
  leaseMany(options: LeaseOptions, count: number): Job[];
  /** Leases one job that is ready now. Throws Refusal (404, 409). */
  lease(id: string, worker: string): Job;
  /** §6.2.8. With `reported`, what the worker reports of its usage goes on the row of the attempt (§6.11). Throws Refusal (400, 404, 409). */
  complete(id: string, file: string, reported?: ReportedUsage): Promise<Job>;
  /** J5, J6 or J7. Throws Refusal (400, 404, 409). */
  fail(id: string, reason: string): Job;
  /** §6.2.7. Returns how many leases it ended. */
  expire(): number;
  /** §6.2.9, with the cascade. Throws Refusal (404, 409). */
  cancel(id: string): Job;
  /** J8: a task of the statuses of §6.2.10. Throws Refusal (404, 409). */
  park(id: string): Job;
  /** J9. Throws Refusal (404, 409). */
  retry(id: string): Job;
  /** J2. With a `onceKey`, when a job with that key exists it returns that job and writes nothing. */
  openTodo(input: TodoInput): Job;
  /** J12. Throws Refusal (404, 409). */
  finishTodo(id: string, note?: string): Job;
  /** §6.2.9. Returns how many jobs it touched. */
  cancelRunJobs(runId: string): number;
  /** The ready job that has waited longest. */
  oldestReady(): Job | undefined;
  /** Called after a change that succeeded in this process. Returns what removes it. */
  onChange(listener: () => void): () => void;
  limits(): QueueLimits;
}

// ---- the write-set check (§6.2.8) ----

/** One file as it stood: how big it is, and when it was last written. */
export interface Stamp {
  size: number;
  mtimeMs: number;
  /** A digest of the content of the file. Absent where the look did not read it by content: a file too large, one met past what a look reads, or one the disk would not read (§6.2.8). */
  hash?: string;
}

/** The files that stood in the folders looked at, by their path relative to the root. */
export type Snapshot = Record<string, Stamp>;

/** What the look asks of the disk. A test stands in for a disk that will not say. */
export interface LookDisk {
  /** Opens a folder to read what stands in it; throws when it is not there or not to be opened. */
  open(folder: string): Dir;
  /** What stands at a file. Throws when it is not to be looked at. */
  stamp(file: string): Stamp;
  /** The content of a file, to digest it. Throws when it is not to be read. */
  read(file: string): Uint8Array;
}

/** A file of the folders looked at that is not as the lease found it. `added`: nothing stood there at the lease. */
export interface Changed {
  /** Relative to the root, forward slashes. */
  path: string;
  added: boolean;
  /** Whether the lease read it by content: then putting it back as it was clears the refusal. */
  byContent: boolean;
}
