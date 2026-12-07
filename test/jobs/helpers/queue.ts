// A queue of the test's own: a company in a temporary folder, the queue on it, and the jobs a test puts
// in it. Nothing here reaches the machine: no model, no network, and the clock is the test's.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execute, iso, nextId, query, recentEvents, Refusal } from "../../../src/core/index.ts";
import type { Row } from "../../../src/core/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { EnqueueInput, Job, Queue, QueueOptions, TodoInput } from "../../../src/jobs/index.ts";
import { rejection } from "../../core/helpers/check.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";
import type { TestContext } from "node:test";

export const MINUTE = 60_000;
/** The run the ticks of a test belong to. */
export const RUN = "r-1";

export interface Rig {
  world: World;
  queue: Queue;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** Puts a task of the role "writer" in the queue, queued by the operator. */
  task(overrides?: Partial<EnqueueInput>): Job;
  /** Puts a tick of the run `runId` (r-1 unless said) at the stage "draft" in the queue. */
  tick(overrides?: Partial<EnqueueInput>): Job;
  /** Opens a to-do for the operator. */
  todo(overrides?: Partial<TodoInput>): Job;
  /** The first file a job writes: its report. */
  report(job: Job): string;
  /** Writes a job's report under the root. */
  write(job: Job, text?: string): void;
  /** The rows of `job_attempts`. */
  attempts(): Row[];
  /** The kinds of the events of the log, oldest first. */
  kinds(): string[];
  /** The messages of the events of the log, oldest first. */
  messages(): string[];
}

export interface RigOptions {
  world?: WorldOptions;
  queue?: QueueOptions;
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
  const queue = createQueue(world.ctx, options?.queue);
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
  return {
    world,
    queue,
    t0: world.clock.now(),
    task: (overrides) => make("task", overrides),
    tick: (overrides) => make("tick", overrides),
    todo: (overrides) => queue.openTodo({ title: "A to-do", origin: "operator", ...overrides }),
    report: (job) => job.writes[0],
    write: (job, text = "A report.\n") => {
      const path = join(world.root, ...job.writes[0].split("/"));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, "utf8");
    },
    attempts: () => query(world.ctx.ledger, "SELECT * FROM job_attempts ORDER BY jobId, attempt"),
    kinds: () => recentEvents(world.ctx.ledger, 500).map((one) => one.kind).reverse(),
    messages: () => recentEvents(world.ctx.ledger, 500).map((one) => one.message).reverse(),
  };
}

/** What a promise must refuse with: a Refusal of this status whose message is, or matches, `message`. */
export async function refused(make: () => Promise<unknown>, status: 400 | 403 | 404 | 409, message: string | RegExp): Promise<void> {
  const error = await rejection(make, "refused", message);
  assert.ok(error instanceof Refusal, `a Refusal, and not ${String(error)}`);
  assert.equal(error.status, status);
}

/** A job as the ledger keeps it, column for column: what a hand was dealt, not what the queue mapped it to. */
export function rowOf(world: World, table: "jobs" | "job_attempts", where: string, params: (string | number)[] = []): Row | undefined {
  return query(world.ctx.ledger, `SELECT * FROM ${table} WHERE ${where}`, params)[0];
}
