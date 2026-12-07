// What the tests of the worker loop (§6.13) ask of the answer of a step, in every file: the job it
// handed out, a stop it said, and the refusal for a call that names no worker.
import assert from "node:assert/strict";
import type { JobHandout } from "../../../src/jobs/index.ts";
import type { WorkerStep, WorkerStopReason } from "../../../src/transports/index.ts";

/** The refusal for a call of the loop that names no worker: every job is leased to a name. */
export const NEEDS_AS = "worker needs --as <your worker name>: every job is leased to a name";

/** The job a step handed out: it must have, or the test fails here. */
export function jobOf(step: WorkerStep): JobHandout {
  assert.ok(step.ok && !step.stop, `a job was handed out, and not ${JSON.stringify(step)}`);
  return step.job;
}

/** Says that a step told the worker to stop, and why. */
export function says(step: WorkerStep, reason: WorkerStopReason): void {
  assert.deepEqual(step, { ok: true, stop: true, reason });
}
