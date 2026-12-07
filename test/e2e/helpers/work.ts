// Doing a job without a process, on the clock of the test: what a session does, in the process of the
// test. A job is queued as the operator queues it, a worker of a name takes it, the report is written
// under the root, and the report is offered to the queue, which checks it before anything is accepted.
import assert from "node:assert/strict";
import { createTask, Refusal } from "../../../src/index.ts";
import type { App, Job } from "../../../src/index.ts";
import { rejection } from "../../core/helpers/check.ts";
import type { Rig } from "./rig.ts";

/** Queues a task of a role with its default task, as the operator does (origin `operator`). */
export function taskOf(app: App, role: string): Job {
  return createTask(app.ctx, app.queue, { role, origin: "operator" });
}

/** A worker takes the job. */
export function take(app: App, job: Job, worker = "ann"): Job {
  return app.queue.lease(job.id, worker);
}

/** Offers the report to the queue: what `tick done --ok` does. Throws the refusal of the queue when the report is not accepted. */
export function offer(app: App, job: Job, file: string): Promise<Job> {
  return app.queue.complete(job.id, file);
}

/** A new task of a role, taken by a worker, with `text` written as its report: ready to be offered. Gives the job as the worker holds it, and the file. */
export function takenTask(r: Rig, app: App, role: string, text: string, worker = "ann"): { job: Job; file: string } {
  const taken = take(app, taskOf(app, role), worker);
  const file = taken.writes[0];
  r.write(file, text);
  return { job: taken, file };
}

/** The report is refused: the refusal, with its status 409, and the job stays with its worker, its attempt going on (section 6.2.8). */
export async function refusedReport(app: App, job: Job, file: string, message: string | RegExp): Promise<Refusal> {
  const error = await rejection(() => offer(app, job, file), "refused", message);
  assert.ok(error instanceof Refusal, `a Refusal, and not ${String(error)}`);
  assert.equal(error.status, 409);
  const held = app.queue.get(job.id) as Job;
  assert.deepEqual([held.status, held.leasedBy, held.attempts, held.doneAt, held.result, held.error], ["leased", job.leasedBy, 1, null, null, null], "the job stays with the worker: nothing was accepted and nothing was ended");
  return error;
}
