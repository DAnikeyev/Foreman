// The report of a child as a headless transport hands it to the queue (§6.12, step 5), and what the
// answer of the queue makes of the attempt: refused by code; ended by a cancellation or by a lease that
// ran out while the report was checked; accepted after a stop was asked for. The child is a fake here,
// and no program runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createValidatorRegistry } from "../../src/jobs/index.ts";
import type { ValidatorRegistry } from "../../src/jobs/index.ts";
import { until } from "../core/helpers/world.ts";
import { LEASE, MINUTE, rig, said, start, stopped, turns, writesAndEnds } from "./helpers/rig.ts";

/** A queue whose validator of the role "writer" lets `meanwhile` happen and then finds nothing wrong: what goes on between the check of a report and its acceptance (§6.2.8). */
function meanwhile(meanwhile: () => void): ValidatorRegistry {
  const validators = createValidatorRegistry();
  validators.set("writer", () => {
    meanwhile();
    return [];
  });
  return validators;
}

test("a report that code refuses: the attempt is failed with the refusal, which names the file and what to fix", async (t) => {
  const validators = createValidatorRegistry();
  validators.set("writer", () => ["the report gives no source for its first number: give one for each number"]);
  const r = rig(t, { queue: { validators } });
  const job = r.task();
  const it = start(r);
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");

  const refused = `${job.id} is not accepted: the report gives no source for its first number: give one for each number`;
  assert.equal(r.queue.get(job.id)?.error, `after 1 attempt: ${refused}`);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", refused]]);
  assert.deepEqual([it.handle.state().lastError, it.handle.state().lastExit?.code], [refused, 0], "the child ended well; its report did not");
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued"]);
});

test("a stop that comes while a report is being checked is waited for: the check ends, and the job is done, not failed", { timeout: 10_000 }, async (t) => {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let checking = 0;
  const validators = createValidatorRegistry();
  validators.set("writer", async () => {
    checking += 1;
    await gate;
    return [];
  });
  const r = rig(t, { queue: { validators } });
  const job = r.task();
  const it = start(r);
  writesAndEnds(r, it.spawn);
  await until(() => checking === 1, "the report to be being checked");
  assert.equal(it.handle.state().running.length, 0, "the child is gone; only its report is still being looked at");

  const stopping = stopped(it.handle);
  release();
  await stopping;
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.error, it.spawn.starts[0]?.child.stops], ["done", null, 0]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["done", null]]);
  assert.deepEqual([it.handle.state().lastError, it.handle.state().running.length], [null, 0]);
});

test("a job the operator cancels while its report is being checked: the queue ends it cancelled and refuses the report, and the transport spends its attempt no second time", async (t) => {
  // The cancellation comes in the moment between the check and the acceptance.
  let cancel = (): void => undefined;
  const r = rig(t, { queue: { validators: meanwhile(() => cancel()) } });
  const job = r.task();
  cancel = () => r.queue.cancel(job.id);
  const it = start(r);
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(job.id)?.status === "cancelled", "the job to end cancelled");
  await said(it, "not spent twice");

  // Ended once, by the queue (J7): the report is not accepted, and the transport fails the attempt no more over it.
  assert.deepEqual([r.queue.get(job.id)?.error, r.attempts().map((row) => [row.outcome, row.error])], [null, [["cancelled", null]]]);
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.cancelled", "job.cancelled"], "asked for, and then ended");
  assert.deepEqual([it.handle.state().lastError, it.handle.state().lastExit?.code, it.handle.state().running.length], [null, 0, 0], "the operator's doing is no fault of the transport: its last error stays as it was");
});

test("a report whose check outlasts the lease of its job: the queue ends the lease and refuses the report, and the transport fails the attempt no second time", async (t) => {
  // The check takes longer than the lease had left (D48).
  let age = (): void => undefined;
  const r = rig(t, { queue: { validators: meanwhile(() => age()) } });
  const job = r.task();
  age = () => r.clock.advance(LEASE + MINUTE);
  const it = start(r);
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(job.id)?.status === "queued", "the job to be back in the queue");
  await said(it, "not spent twice");

  assert.deepEqual([r.queue.get(job.id)?.error, it.handle.state().lastError], ["after 1 attempt: the lease ran out", null], "ended once, as a lease that ran out: not failed again by the transport");
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["lease-expired", "the lease ran out"]]);
  assert.deepEqual([r.kinds(), it.handle.state().running.length], [["job.created", "job.leased", "job.requeued"], 0]);
  // It waits out its backoff like any job that went back, and is not taken at once.
  await turns();
  assert.equal(it.spawn.starts.length, 1);
});
