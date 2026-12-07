// What a test of the server puts in the company's ledger before it asks: jobs in every state a row
// needs, runs as the engine leaves them, a report where a role writes it, and the timers a server has.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execute, now } from "../../../src/core/index.ts";
import type { Job } from "../../../src/jobs/index.ts";
import { routineTimer, startRun } from "../../../src/pipeline/index.ts";
import { createRoles, createTask, roleTimers } from "../../../src/roles/index.ts";
import type { TimerRow } from "../../../src/timers/index.ts";
import type { Rig } from "./rig.ts";

/** Registers the timers a server has: one a role (§6.4.7) and the routine. */
export function registerTimers(r: Rig): void {
  for (const definition of [...roleTimers(r.ctx, createRoles(r.ctx), r.queue), routineTimer(r.ctx)]) r.timers.register(definition);
}

/** A task of the writer, queued by the operator with a title of its own. */
export function task(r: Rig, title: string): Job {
  return createTask(r.ctx, r.queue, { role: "writer", title, task: `Write the report: ${title}.`, origin: "operator" });
}

/** A to-do for the operator, open. */
export function todo(r: Rig, title: string): Job {
  return r.queue.openTodo({ title, origin: "operator" });
}

/** The path of a job's report, relative to the root. */
export function reportPath(job: Job): string {
  return `company/reports/writer/${job.id}.md`;
}

/** Writes a job's report where the role writes it, and gives its path. */
export function writeReport(r: Rig, job: Job, text = "# A report\n\nWritten for the test."): string {
  const path = reportPath(job);
  mkdirSync(dirname(join(r.world.root, path)), { recursive: true });
  writeFileSync(join(r.world.root, path), text);
  return path;
}

/** A task leased by a worker, ready to be reported. */
export function leased(r: Rig, title: string, worker: string): Job {
  const job = task(r, title);
  return r.queue.lease(job.id, worker);
}

/** A run waiting at its `release` stage for a to-do, as the engine leaves it (S4, R5). The rows are the pipeline's, written by hand. Gives the to-do. */
export function waitingRun(r: Rig, id: string): Job {
  const at = now(r.ctx);
  const gate = r.queue.openTodo({ title: `Approve the brief (${id})`, note: `run ${id} waits at stage release`, origin: "operator", onceKey: `stage:${id}:release` });
  execute(r.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt, startedAt, waitingFor) VALUES (?, 'brief', 'waiting', 'operator', ?, ?, ?)", [id, at, at, gate.id]);
  execute(
    r.ctx.ledger,
    "INSERT INTO stages (runId, name, title, position, kind, status, attempts, activeMs, waitedMs, startedAt, endedAt, jobId) VALUES (?, 'draft', 'Write the draft', 0, 'job', 'done', 1, 0, 0, ?, ?, NULL), (?, 'release', 'Approve the brief', 1, 'operator', 'waiting', 1, 0, 0, ?, NULL, ?)",
    [id, at, at, id, at, gate.id],
  );
  return gate;
}

/** A run that failed at its first stage, as the engine leaves it (R4, S5, S10). */
export function failedRun(r: Rig, id: string): void {
  const at = now(r.ctx);
  execute(r.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt, startedAt, endedAt, error) VALUES (?, 'brief', 'failed', 'operator', ?, ?, ?, 'stage draft failed: nobody came')", [id, at, at, at]);
  execute(
    r.ctx.ledger,
    "INSERT INTO stages (runId, name, title, position, kind, status, attempts, activeMs, waitedMs, startedAt, endedAt, error) VALUES (?, 'draft', 'Write the draft', 0, 'job', 'failed', 1, 0, 0, ?, ?, 'nobody came'), (?, 'release', 'Approve the brief', 1, 'operator', 'skipped', 0, 0, 0, NULL, NULL, NULL)",
    [id, at, at, id],
  );
}

/** A run queued by the operator, with its stages. */
export function queuedRun(r: Rig): { id: string } {
  return startRun(r.ctx, { origin: "operator" });
}

/** The timer of the writer's schedule. */
export function scheduleOf(r: Rig): TimerRow {
  const timer = r.timers.get("role:writer");
  assert.ok(timer !== undefined, "the writer's schedule is registered");
  return timer;
}
