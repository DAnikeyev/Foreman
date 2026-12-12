// A company of the test's own, with the real queue on it. The usage area reads what the queue writes,
// so an attempt of a test is made by the queue itself, leased, reported, released and retried. Only
// where a test needs more rows than a queue makes in the time of a test are they written by hand,
// in the shape the queue writes them. Nothing here reaches the machine: no model, no network, and
// the clock is the test's.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { execute, iso, nextId, tx } from "../../../src/core/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { AttemptOutcome, EnqueueInput, Job, Queue, ReportedUsage, TodoInput } from "../../../src/jobs/index.ts";
import type { UsageGroup, UsageRow } from "../../../src/usage/index.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** The run the ticks of a test belong to. */
const RUN = "r-1";
/** The worker a test leases as unless it names another. */
const ANN = "ann";

/** A moment of the machine's calendar, built as a local time is read: never a written zone offset (§2.4). */
export function local(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, month, day, hour, minute, 0, 0).getTime();
}

/** The day of a moment as the calendar of the machine's zone names it, from the `Date` getters. */
export function dayOf(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Every outcome, at zero: the shape a count has, whichever of them the rows hold. */
const NO_OUTCOME = { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 0 };

/** What the workers reported of nothing: a count that nobody gave is null, and never a zero. */
export const NO_REPORT = { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null };

/** A summary of nothing: every count at zero, and no group. */
export const NOTHING = {
  attempts: 0,
  promptChars: 0,
  wallMs: 0,
  byOutcome: NO_OUTCOME,
  reported: NO_REPORT,
  byRole: [],
  byWorker: [],
  byDay: [],
  byModel: [],
};

/** What a sum holds, added up by hand: the area's sums are checked against this, and never against themselves. */
export interface Counted {
  attempts: number;
  promptChars: number;
  wallMs: number;
  byOutcome: Record<string, number>;
  reported: { attempts: number; inputTokens: number; outputTokens: number; cachedTokens: number | null; reasoningTokens: number | null; costUsd: number | null };
}

/** Adds what was reported up by hand: apart from the characters and the time, and a count nobody gave stays null. */
function countReports(target: Counted["reported"], reported: { attempts: number; inputTokens: number; outputTokens: number; cachedTokens: number | null; reasoningTokens: number | null; costUsd: number | null }): void {
  target.attempts += reported.attempts;
  target.inputTokens += reported.inputTokens;
  target.outputTokens += reported.outputTokens;
  for (const field of ["cachedTokens", "reasoningTokens", "costUsd"] as const) {
    if (reported[field] !== null) target[field] = (target[field] ?? 0) + reported[field];
  }
}

/** Adds rows up by hand. */
export function fold(rows: readonly UsageRow[]): Counted {
  const counted: Counted = { attempts: 0, promptChars: 0, wallMs: 0, byOutcome: { ...NO_OUTCOME }, reported: { ...NO_REPORT } };
  for (const row of rows) {
    counted.attempts += 1;
    counted.promptChars += row.promptChars ?? 0;
    counted.wallMs += row.wallMs ?? 0;
    counted.byOutcome[row.outcome] = (counted.byOutcome[row.outcome] ?? 0) + 1;
    if (row.reported !== null) countReports(counted.reported, { attempts: 1, ...row.reported });
  }
  return counted;
}

/** Adds the sums of groups up by hand: a breakdown must add up to what it breaks down. */
export function addUp(groups: readonly UsageGroup[]): Counted {
  const counted: Counted = { attempts: 0, promptChars: 0, wallMs: 0, byOutcome: { ...NO_OUTCOME }, reported: { ...NO_REPORT } };
  for (const group of groups) {
    counted.attempts += group.attempts;
    counted.promptChars += group.promptChars;
    counted.wallMs += group.wallMs;
    for (const [outcome, count] of Object.entries(group.byOutcome)) counted.byOutcome[outcome] = (counted.byOutcome[outcome] ?? 0) + count;
    countReports(counted.reported, group.reported);
  }
  return counted;
}

/** The counts of a sum, in the order a count of nothing writes them. */
export function ended(done: number, failed: number, leaseExpired: number, cancelled: number): Record<string, number> {
  return { running: 0, done, failed, "lease-expired": leaseExpired, cancelled };
}

/** A job written by hand: what a usage row needs of one. */
export interface SeededJob {
  id: string;
  kind?: "tick" | "task";
  /** Null is a job without a role, which the queue never makes and a ledger can hold. */
  role?: string | null;
  promptChars?: number | null;
}

/** An attempt written by hand. Its time is worked out as the queue works it out unless it is given. */
export interface SeededAttempt {
  worker: string;
  /** In ms. */
  startedAt: number;
  /** In ms; left out, the attempt runs. */
  endedAt?: number;
  outcome?: AttemptOutcome;
  wallMs?: number | null;
  error?: string | null;
  /** What its worker reported; null unless given. */
  reported?: ReportedUsage;
}

export interface Rig {
  world: World;
  queue: Queue;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** Moves the clock to a moment. */
  at(ms: number): void;
  /** Puts a task of the role "writer" in the queue, queued by the operator. */
  task(overrides?: Partial<EnqueueInput>): Job;
  /** Puts a tick of the run `RUN` at the stage "draft" in the queue. */
  tick(overrides?: Partial<EnqueueInput>): Job;
  /** Opens a to-do for the operator. */
  todo(overrides?: Partial<TodoInput>): Job;
  /** Writes a job's report under the root. */
  write(job: Job, text?: string): void;
  /** A worker takes the job now: the attempt starts at the moment of the clock. */
  take(job: Job, worker?: string): Job;
  /** A worker reports the job well: its report is written, and the queue accepts it, with what the worker reports of its usage when it reports one. */
  done(job: Job, reported?: ReportedUsage): Promise<Job>;
  /** A worker reports that the work cannot be done. */
  fails(job: Job, reason?: string): Job;
  /** Writes a job and its attempts by hand, numbered from 1. */
  seed(job: SeededJob, attempts: SeededAttempt[]): void;
}

export interface RigOptions {
  world?: WorldOptions;
}

/** A run for the ticks of a test: a tick's row names its run, the table is the pipeline's, and a test writes one row of it by hand. */
function seedRun(world: World, id: string): void {
  execute(world.ctx.ledger, "INSERT OR IGNORE INTO runs (id, pipeline, status, origin, createdAt) VALUES (?, 'brief', 'running', 'operator', ?)", [
    id,
    iso(world.clock.now()),
  ]);
}

export function rig(t: TestContext, options?: RigOptions): Rig {
  const world = makeWorld(options?.world);
  t.after(() => world.close());
  const queue = createQueue(world.ctx);
  let serial = 0;
  const make = (kind: "tick" | "task", overrides: Partial<EnqueueInput> = {}): Job => {
    serial += 1;
    const id = overrides.id ?? nextId(world.ctx, "job");
    const input: EnqueueInput = {
      id,
      kind,
      role: "writer",
      title: `Job ${serial}`,
      prompt: `# ${kind === "tick" ? "Tick" : "Task"} ${id}: Job ${serial}\n\nWrite the report.\n`,
      task: ["Write the report."],
      writes: [{ path: `company/reports/writer/${id}.md`, shape: "A report" }],
      origin: "operator",
      // The pipeline queues a tick for a stage of its run.
      ...(kind === "tick" ? { runId: RUN, stage: "draft", origin: "pipeline" as const } : {}),
      ...overrides,
    };
    if (input.runId !== null && input.runId !== undefined) seedRun(world, input.runId);
    return queue.enqueue(input);
  };
  /** The report of a job: the first file it was to write. A path of a prompt is relative to the root, with forward slashes. */
  const report = (job: Job): string => job.writes[0];
  const write = (job: Job, text = "A report.\n"): void => {
    const path = join(world.root, ...report(job).split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, "utf8");
  };
  return {
    world,
    queue,
    t0: world.clock.now(),
    at: (ms) => world.clock.set(ms),
    task: (overrides) => make("task", overrides),
    tick: (overrides) => make("tick", overrides),
    todo: (overrides) => queue.openTodo({ title: "A to-do", origin: "operator", ...overrides }),
    write,
    take: (job, worker = ANN) => queue.lease(job.id, worker),
    done: async (job, reported) => {
      write(job);
      return queue.complete(job.id, report(job), reported);
    },
    fails: (job, reason = "the work cannot be done") => queue.fail(job.id, reason),
    seed: (job, attempts) => {
      const last = attempts[attempts.length - 1];
      tx(world.ctx.ledger, () => {
        execute(
          world.ctx.ledger,
          "INSERT INTO jobs (id, kind, status, role, title, promptChars, task, writes, origin, createdAt, attempts, maxAttempts) VALUES (?, ?, ?, ?, ?, ?, '[]', '[]', 'operator', ?, ?, ?)",
          [job.id, job.kind ?? "task", last?.endedAt === undefined ? "leased" : "done", job.role ?? null, job.id, job.promptChars ?? null, iso(attempts[0]?.startedAt ?? 0), attempts.length, 3],
        );
        attempts.forEach((one, index) => {
          const endedAt = one.endedAt === undefined ? null : iso(one.endedAt);
          execute(world.ctx.ledger, "INSERT INTO job_attempts (jobId, attempt, worker, startedAt, endedAt, wallMs, outcome, error, reported) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
            job.id,
            index + 1,
            one.worker,
            iso(one.startedAt),
            endedAt,
            endedAt === null ? null : (one.wallMs ?? (one.endedAt as number) - one.startedAt),
            one.outcome ?? (endedAt === null ? "running" : "done"),
            one.error ?? null,
            one.reported === undefined ? null : JSON.stringify(one.reported),
          ]);
        });
      });
    },
  };
}
