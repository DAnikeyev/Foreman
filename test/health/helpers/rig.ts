// A company of the test's own for health: a folder in the temporary files, a clock the test moves, the
// queue, and rows of the tables other areas write, written by hand as a server leaves them. Nothing here
// reaches the machine: no model, no network, and the clock is the test's.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { execute, iso, nextId, query, queryOne } from "../../../src/core/index.ts";
import type { Param } from "../../../src/core/index.ts";
import { assessHealth } from "../../../src/health/index.ts";
import type { Finding, Health, HealthCheck, HealthInput } from "../../../src/health/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { EnqueueInput, Job, Queue, QueueOptions, TodoInput } from "../../../src/jobs/index.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
/** `worker.idleMinutes` as it is by default (§6.23). */
export const IDLE = 30;
/** `DEFAULT_STALE_MS` of the engine (§6.3.5). */
export const STALE = 10 * MINUTE;

/** A role as `roles.json` writes it: the ten fields, with a report path of its own and no charter. */
export function role(id: string): Record<string, unknown> {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    purpose: `Does the work of the ${id}.`,
    charter: null,
    defaultTask: [],
    writes: [{ path: `company/reports/${id}/<job>.md`, shape: "A report" }],
    commands: [],
    rules: [],
    manages: [],
    scheduleDefault: { kind: "daily", time: "09:00" },
  };
}

export function rolesFile(...ids: string[]): { roles: Record<string, unknown>[] } {
  return { roles: ids.map(role) };
}

export interface RunFields {
  status?: string;
  pipeline?: string;
  createdAt?: number;
  /** Null for a run that was never claimed. */
  startedAt?: number | null;
  error?: string;
  owner?: number | null;
  /** Null for a run whose owner never beat. */
  heartbeatAt?: number | null;
}

export interface StageFields {
  status?: string;
  kind?: string;
  position?: number;
  startedAt?: number | null;
}

export interface TimerFields {
  enabled?: boolean;
  nextRunAt?: number | null;
  lastFiredAt?: number | null;
  lastError?: string | null;
}

export interface Rig {
  world: World;
  queue: Queue;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** A `HealthInput` with nothing wrong: the bridge in force, no server here, no roles validated. */
  input(change?: Partial<HealthInput>): HealthInput;
  assess(change?: Partial<HealthInput>, checks?: readonly HealthCheck[]): Health;
  /** A task of the role "writer", queued by the operator. */
  task(overrides?: Partial<EnqueueInput>): Job;
  /** A tick of the run r-1 at the stage "draft", queued by the pipeline. The row of the run is written for it. */
  tick(overrides?: Partial<EnqueueInput>): Job;
  /** Opens a to-do for the operator. */
  todo(overrides?: Partial<TodoInput>): Job;
  /** A row of `runs`: the table is the pipeline's. */
  run(id: string, fields?: RunFields): void;
  /** A row of `stages` for a run. */
  stage(runId: string, name: string, fields?: StageFields): void;
  /** A row of `timers`: the table is the timers'. A daily timer, off, unless said. */
  timer(id: string, fields?: TimerFields): void;
  /** A worker the ledger knows, whose last visit was at `at` (now unless said): the table is the transports'. */
  visit(name: string, at?: number): void;
  /** The to-dos, whole. */
  todos(): Job[];
  /** The rows of `job_attempts`. */
  attempts(): Record<string, unknown>[];
  /** How many lines the event log holds. */
  events(): number;
}

export interface RigOptions {
  world?: WorldOptions;
  queue?: QueueOptions;
}

/** The moment as a column keeps it: a number given is that moment, null is nothing, and left out is the fallback. */
function kept(given: number | null | undefined, fallback: number | null): string | null {
  if (given === undefined) return fallback === null ? null : iso(fallback);
  return given === null ? null : iso(given);
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  // A test that gives no roles has no file of them: an empty company.
  const world = makeWorld(options.world);
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const queue = createQueue(world.ctx, options.queue);

  const input = (change: Partial<HealthInput> = {}): HealthInput => ({
    idleMinutes: IDLE,
    transportId: "bridge",
    registeredTransports: ["bridge"],
    transport: null,
    following: [],
    validated: [],
    configs: [],
    staleMs: STALE,
    ...change,
  });

  let serial = 0;
  const make = (kind: "tick" | "task", overrides: Partial<EnqueueInput>): Job => {
    serial += 1;
    const id = overrides.id ?? nextId(world.ctx, "job");
    const seed: EnqueueInput = {
      id,
      kind,
      role: "writer",
      title: `Job ${serial}`,
      prompt: `# ${kind === "tick" ? "Tick" : "Task"} ${id}: Job ${serial}\n\nWrite the report.\n`,
      task: ["Write the report."],
      writes: [{ path: `company/reports/writer/${id}.md`, shape: "A report" }],
      origin: "operator",
      // The pipeline queues a tick for a stage of its run.
      ...(kind === "tick" ? { runId: "r-1", stage: "draft", origin: "pipeline" as const } : {}),
      ...overrides,
    };
    if (seed.runId !== null && seed.runId !== undefined) {
      execute(ledger, "INSERT OR IGNORE INTO runs (id, pipeline, status, origin, createdAt) VALUES (?, 'brief', 'running', 'operator', ?)", [seed.runId, iso(world.clock.now())]);
    }
    return queue.enqueue(seed);
  };

  return {
    world,
    queue,
    t0: world.clock.now(),
    input,
    assess: (change, checks) => assessHealth(world.ctx, input(change), checks),
    task: (overrides = {}) => make("task", overrides),
    tick: (overrides = {}) => make("tick", overrides),
    todo: (overrides = {}) => queue.openTodo({ title: "A to-do", origin: "operator", ...overrides }),
    run: (id, fields = {}) => {
      const created = fields.createdAt ?? world.clock.now();
      execute(
        ledger,
        "INSERT OR REPLACE INTO runs (id, pipeline, status, origin, createdAt, startedAt, endedAt, error, owner, heartbeatAt, waitingFor) VALUES (?, ?, ?, 'operator', ?, ?, NULL, ?, ?, ?, NULL)",
        [id, fields.pipeline ?? "brief", fields.status ?? "running", iso(created), kept(fields.startedAt, created), fields.error ?? null, fields.owner ?? null, kept(fields.heartbeatAt, null)],
      );
    },
    stage: (runId, name, fields = {}) => {
      execute(
        ledger,
        "INSERT OR REPLACE INTO stages (runId, name, title, position, kind, status, attempts, limitMinutes, activeMs, waitedMs, startedAt, endedAt, error, log, jobId) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 0, 0, ?, NULL, NULL, '', NULL)",
        [runId, name, name, fields.position ?? 0, fields.kind ?? "job", fields.status ?? "done", kept(fields.startedAt, null)],
      );
    },
    timer: (id, fields = {}) => {
      execute(
        ledger,
        "INSERT OR REPLACE INTO timers (id, title, kind, everyMinutes, time, weekday, at, enabled, nextRunAt, lastFiredAt, lastFiredKey, lastError, updatedAt) VALUES (?, ?, 'daily', NULL, '09:00', NULL, NULL, ?, ?, ?, NULL, ?, ?)",
        [id, id, fields.enabled ? 1 : 0, kept(fields.nextRunAt, null), kept(fields.lastFiredAt, null), fields.lastError ?? null, iso(world.clock.now())] as Param[],
      );
    },
    visit: (name, at) => {
      execute(ledger, "INSERT OR REPLACE INTO workers (name, lastVisitAt, sittingStartedAt, sittingMaxJobs, sittingMaxMinutes, jobsTaken, stopRequested) VALUES (?, ?, NULL, NULL, NULL, 0, 0)", [
        name,
        iso(at ?? world.clock.now()),
      ]);
    },
    todos: () => queue.list({ kind: "todo" }).map((one) => queue.get(one.id) as Job),
    attempts: () => query(ledger, "SELECT * FROM job_attempts ORDER BY jobId, attempt"),
    events: () => Number(queryOne(ledger, "SELECT COUNT(*) AS n FROM events")?.n ?? 0),
  };
}

/** The codes of the findings of a health, in their order. */
export function codes(health: Health): string[] {
  return health.findings.map((one) => one.code);
}

/** The one finding of a health with this code. A test that asks for it went wrong before this line if it is not there, or there twice. */
export function findingOf(health: Health, code: string): Finding {
  const found = health.findings.filter((one) => one.code === code);
  assert.equal(found.length, 1, `one finding ${code}, and not ${found.length}: ${codes(health).join(", ") || "none"}`);
  return found[0];
}

/** Says that a health has no finding of this code. */
export function noFinding(health: Health, code: string): void {
  assert.equal(health.findings.some((one) => one.code === code), false, `no finding ${code}: ${codes(health).join(", ") || "none"}`);
}

/** Ends a job's three attempts with reports of failure, the clock past each backoff (§6.2.6): the job is `failed` for good. */
export function failForGood(r: Rig, job: Job, reason = "could not write the report"): void {
  const workers = ["ann", "ben", "cy"];
  const backoff = [0, 1, 5];
  workers.forEach((worker, attempt) => {
    r.world.clock.advance(backoff[attempt] * MINUTE);
    r.queue.lease(job.id, worker);
    r.queue.fail(job.id, reason);
  });
}

/** A task that failed for good. Gives the job and the moment it failed. */
export function failedTask(r: Rig, overrides: Partial<EnqueueInput> = {}, reason = "could not write the report"): { job: Job; failedAt: number } {
  const job = r.task(overrides);
  failForGood(r, job, reason);
  return { job, failedAt: r.world.clock.now() };
}

/** A lease that ran out and was ended: the attempt is `lease-expired`, and the job waits out its backoff (§6.2.7). Gives the job and the moment its lease ran out. */
export function lostLease(r: Rig, worker = "ann"): { job: Job; ranOutAt: number } {
  const job = r.task();
  r.queue.lease(job.id, worker);
  const ranOutAt = r.world.clock.now() + r.queue.limits().leaseMinutes * MINUTE;
  r.world.clock.advance(ranOutAt - r.world.clock.now() + SECOND);
  r.queue.expire();
  return { job, ranOutAt };
}

/** Keeps what the test's own process writes with console.error, and puts the writer back when the test ends. Returns the lines. */
export function quiet(t: TestContext): string[] {
  const was = console.error;
  const lines: string[] = [];
  console.error = (line: string) => {
    lines.push(line);
  };
  t.after(() => {
    console.error = was;
  });
  return lines;
}
