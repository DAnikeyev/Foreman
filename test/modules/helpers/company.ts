// A company where something of everything happened: a job in every state, a run in every state, a
// timer with an error, a worker, events and attempts. What a queue makes in the time of a test is
// made by the real queue; the rest is written by hand where a test needs more than a queue or an
// engine makes in that time, as the other rigs do.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { addEvent, execute, iso, nextId, tx } from "../../../src/core/index.ts";
import type { Ledger } from "../../../src/core/index.ts";
import type { Job } from "../../../src/jobs/index.ts";
import { getRun, startRun } from "../../../src/pipeline/index.ts";
import type { Run, RunStatus } from "../../../src/pipeline/index.ts";
import { createWorkerSteps } from "../../../src/transports/index.ts";
import { HOSTILE } from "./rig.ts";
import type { Rig } from "./rig.ts";

/** What `fill` made, by the name it was given. */
export interface Filled {
  jobs: Record<string, Job>;
  runs: Record<string, Run>;
}

/** The states of a run (§6.3.1), each made in this order: the n-th run is `r-n`. */
const STATES: readonly RunStatus[] = ["running", "waiting", "done", "failed", "rejected", "cancelled", "queued"];

/** A line of a stage's log as the engine writes it. */
const LOG = ["the tick is queued", `the worker wrote ${HOSTILE}`, "waiting for the report"];

/** Changes columns of a row the engine owns, outside the time of a test: a run, one of its stages, or a timer. */
function put(ledger: Ledger, table: "runs" | "stages" | "timers", key: string[], fields: Record<string, string | number | null>): void {
  const where = key.length === 1 ? "id = ?" : "runId = ? AND name = ?";
  tx(ledger, () => {
    execute(ledger, `UPDATE ${table} SET ${Object.keys(fields).map((name) => `${name} = ?`).join(", ")} WHERE ${where}`, [
      ...Object.values(fields),
      ...key,
    ]);
  });
}

/** A whole company on the rig. The clock moves only where a backoff must pass. */
export async function fill(r: Rig): Promise<Filled> {
  const { ctx, queue, world } = r;
  const clock = world.clock;
  const jobs: Record<string, Job> = {};
  const runs: Record<string, Run> = {};

  // The runs come first: a tick's row names its run, and the ledger keeps the reference.
  const started = STATES.map((status) => ({ status, run: startRun(ctx, { pipeline: "brief", origin: status === "queued" ? "timer" : "operator" }) }));
  const runOf = (status: RunStatus): string => (started.find((one) => one.status === status) as { run: Run }).run.id;

  const write = (path: string): void => {
    mkdirSync(dirname(join(world.root, path)), { recursive: true });
    writeFileSync(join(world.root, path), `# Report\n\n${HOSTILE}\n`);
  };
  /** A job queued as the operator or the pipeline would queue it. */
  const make = (name: string, kind: "task" | "tick", run?: RunStatus, extra: Partial<Parameters<typeof queue.enqueue>[0]> = {}): Job => {
    const id = nextId(ctx, "job");
    const file = `company/reports/writer/${name.replace(" ", "-")}.md`;
    jobs[name] = queue.enqueue({
      id,
      kind,
      role: "writer",
      title: `${name} ${HOSTILE}`,
      prompt: `# ${kind === "tick" ? "Tick" : "Task"} ${id}: ${name} ${HOSTILE}\n\nOne line with a "quote" & an <angle>.`,
      task: [`${name}: ${HOSTILE}`],
      writes: [{ path: file, shape: "A report" }],
      origin: kind === "tick" ? "pipeline" : "operator",
      runId: run === undefined ? null : runOf(run),
      stage: run === undefined ? null : "draft",
      ...extra,
    });
    return jobs[name];
  };
  /** A worker takes the job, writes the report, and the job is accepted as a worker's would be. */
  const accept = async (name: string): Promise<void> => {
    const job = queue.lease(jobs[name].id, "ann");
    write(job.writes[0]);
    jobs[name] = await queue.complete(job.id, job.writes[0]);
  };
  /** Every attempt fails, with the backoff passed between two: the job is out of attempts (§6.2.6). */
  const exhaust = (name: string): void => {
    const job = jobs[name];
    for (let attempt = 0; attempt < job.maxAttempts; attempt += 1) {
      clock.advance(61 * 60_000);
      queue.lease(job.id, "ann");
      jobs[name] = queue.fail(job.id, `${HOSTILE} went wrong`);
    }
  };
  const keep = (name: string, job: Job): void => {
    jobs[name] = job;
  };

  // What fails for good comes first: its attempts move the clock past every backoff, and a lease
  // taken before them would have run out by the time a card is drawn.
  make("failed", "task");
  exhaust("failed");
  make("tick failed", "tick", "failed");
  exhaust("tick failed");
  const at = iso(clock.now());

  // The tasks.
  make("ready", "task");
  make("backoff", "task");
  queue.lease(jobs.backoff.id, "ann");
  keep("backoff", queue.fail(jobs.backoff.id, "a first failure"));
  make("parked", "task");
  keep("parked", queue.park(jobs.parked.id));
  make("leased", "task");
  keep("leased", queue.lease(jobs.leased.id, `ann ${HOSTILE}`));
  make("done", "task");
  await accept("done");
  make("cancelled", "task");
  keep("cancelled", queue.cancel(jobs.cancelled.id));
  // A task a manager's worker delegated while it held the task above (§6.10).
  make("delegated", "task", undefined, { parentId: jobs.leased.id, origin: "role" });

  // The to-dos: one of each way a to-do can be.
  const open = queue.openTodo({
    title: `Approve the brief ${HOSTILE}`,
    task: [`${HOSTILE}`, "Second line of what is asked."],
    note: `run ${HOSTILE} waits at stage release`,
    origin: "pipeline",
    onceKey: `stage:${runOf("waiting")}:release`,
  });
  jobs["to-do open"] = open;
  jobs["to-do done"] = queue.finishTodo(queue.openTodo({ title: "A to-do that is done", origin: "operator" }).id, "done by hand");
  jobs["to-do cancelled"] = queue.cancel(queue.openTodo({ title: "A to-do that is cancelled", origin: "report" }).id);

  // The ticks: one for a run in each state where its stage has one.
  make("tick queued", "tick", "queued");
  make("tick leased", "tick", "running");
  keep("tick leased", queue.lease(jobs["tick leased"].id, "ann"));
  make("tick done", "tick", "done");
  await accept("tick done");
  make("tick cancelled", "tick", "cancelled");
  keep("tick cancelled", queue.cancel(jobs["tick cancelled"].id));
  // The stage that waits passed its own job stage first.
  make("tick passed", "tick", "waiting");
  await accept("tick passed");

  // The runs and their stages, as the engine would have left them.
  const draft = (run: RunStatus, fields: Record<string, string | number | null>): void => put(ctx.ledger, "stages", [runOf(run), "draft"], fields);
  const release = (run: RunStatus, fields: Record<string, string | number | null>): void => put(ctx.ledger, "stages", [runOf(run), "release"], fields);
  const log = LOG.join("\n");
  put(ctx.ledger, "runs", [runOf("running")], { status: "running", startedAt: at, owner: process.pid, heartbeatAt: at });
  draft("running", { status: "running", attempts: 1, startedAt: at, jobId: jobs["tick leased"].id, waitedMs: 120_000, log });
  put(ctx.ledger, "runs", [runOf("waiting")], { status: "waiting", startedAt: at, waitingFor: open.id });
  draft("waiting", { status: "done", attempts: 1, startedAt: at, endedAt: at, jobId: jobs["tick passed"].id, waitedMs: 5000, log });
  release("waiting", { status: "waiting", attempts: 1, startedAt: at, jobId: open.id });
  put(ctx.ledger, "runs", [runOf("done")], { status: "done", startedAt: at, endedAt: at });
  draft("done", { status: "done", attempts: 1, startedAt: at, endedAt: at, jobId: jobs["tick done"].id, log });
  release("done", { status: "done", attempts: 1, startedAt: at, endedAt: at });
  put(ctx.ledger, "runs", [runOf("failed")], { status: "failed", startedAt: at, endedAt: at, error: `stage draft failed: job ${jobs["tick failed"].id} failed: ${HOSTILE}` });
  draft("failed", { status: "failed", attempts: 3, startedAt: at, endedAt: at, jobId: jobs["tick failed"].id, error: `job ${jobs["tick failed"].id} failed: ${HOSTILE} went wrong`, log });
  release("failed", { status: "skipped" });
  put(ctx.ledger, "runs", [runOf("rejected")], { status: "rejected", startedAt: at, endedAt: at });
  draft("rejected", { status: "done", attempts: 1, startedAt: at, endedAt: at });
  release("rejected", { status: "rejected", attempts: 1, startedAt: at, endedAt: at, error: `rejected by the operator: ${HOSTILE}` });
  put(ctx.ledger, "runs", [runOf("cancelled")], { status: "cancelled", startedAt: at, endedAt: at, error: "cancelled by the operator" });
  draft("cancelled", { status: "cancelled", attempts: 1, startedAt: at, endedAt: at, jobId: jobs["tick cancelled"].id, log });
  release("cancelled", { status: "skipped" });
  for (const status of STATES) runs[status] = getRun(ctx, runOf(status)) as Run;

  // A worker that came, a timer that went wrong, and a line of the log a module wrote.
  const steps = createWorkerSteps(ctx, queue);
  steps.visit("ann");
  steps.visit(`ann ${HOSTILE}`);
  put(ctx.ledger, "timers", ["routine"], { lastError: `${HOSTILE} could not start`, lastFiredAt: at });
  addEvent(ctx.ledger, { at, kind: "desk.made", message: `${HOSTILE} made a thing`, jobId: jobs.done.id, runId: runOf("done"), data: { what: HOSTILE } });
  return { jobs, runs };
}
