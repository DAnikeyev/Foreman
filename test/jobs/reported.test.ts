// What a worker reports of its usage with its report (§6.11): the shape alone is checked, what is kept is the
// worker's own, and it stands on the row of the attempt, beside what the kernel measured and apart from it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso, Refusal } from "../../src/core/index.ts";
import { createValidatorRegistry, reportedUsage } from "../../src/jobs/index.ts";
import type { ReportedUsage } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";

const USAGE: ReportedUsage = { model: "m-1", inputTokens: 12000, cachedTokens: 9000, outputTokens: 800, reasoningTokens: 0, costUsd: 0.04 };
const NEED = "a whole number, 0 or more";

test("a report of every field is kept as it was given; one that leaves a count out keeps null for it, and never a zero", () => {
  assert.deepEqual(reportedUsage(JSON.parse('{"model":"m-1","inputTokens":12000,"cachedTokens":9000,"outputTokens":800,"reasoningTokens":0,"costUsd":0.04}')), USAGE);
  const leftOut: ReportedUsage = { model: "m-2", inputTokens: 10, outputTokens: 2, cachedTokens: null, reasoningTokens: null, costUsd: null };
  assert.deepEqual(reportedUsage({ model: "m-2", inputTokens: 10, outputTokens: 2 }), leftOut);
  assert.deepEqual(reportedUsage({ model: "m-2", inputTokens: 10, outputTokens: 2, cachedTokens: null, reasoningTokens: null, costUsd: null }), leftOut);
  // A zero is a number a worker gave, and so is the largest the ledger can add.
  assert.deepEqual(reportedUsage({ model: "m-3", inputTokens: 0, outputTokens: 0, costUsd: 0 }), { ...leftOut, model: "m-3", inputTokens: 0, outputTokens: 0, costUsd: 0 });
  assert.equal(reportedUsage({ model: "m-3", inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 }).inputTokens, Number.MAX_SAFE_INTEGER);
  assert.equal(reportedUsage({ model: "x".repeat(120), inputTokens: 1, outputTokens: 0 }).model.length, 120, "a name of exactly the most is kept");
});

test("the shape alone is checked, and a refusal names the field and what it must be", () => {
  const anObject = /^the usage must be a JSON object with model, inputTokens and outputTokens; it may hold cachedTokens, reasoningTokens and costUsd$/;
  for (const value of [undefined, null, "x", 7, true, [], [{}]]) refusal(() => reportedUsage(value), 400, anObject);
  refusal(
    () => reportedUsage({ outTokens: 3 }),
    400,
    'the usage holds "outTokens", which is no field of it: the fields are model, inputTokens, cachedTokens, outputTokens, reasoningTokens, costUsd',
  );
  refusal(() => reportedUsage({ inputTokens: 1, outputTokens: 1 }), 400, /^the usage needs a model: a text that is not empty and at most 120 characters long \(got nothing\)$/);
  refusal(() => reportedUsage({ model: " ", inputTokens: 1, outputTokens: 1 }), 400, /^the usage needs a model: .*\(got " "\)$/);
  refusal(() => reportedUsage({ model: "x".repeat(121), inputTokens: 1, outputTokens: 1 }), 400, /^the usage needs a model: .*\(got "x{121}"\)$/);
  refusal(() => reportedUsage({ model: "m" }), 400, `the usage needs inputTokens: ${NEED}`);
  refusal(() => reportedUsage({ model: "m", inputTokens: 1 }), 400, `the usage needs outputTokens: ${NEED}`);
  refusal(() => reportedUsage({ model: "m", inputTokens: 1, outputTokens: null }), 400, `the usage needs outputTokens: ${NEED}`);
  for (const bad of [-1, 1.5, "12", Number.MAX_SAFE_INTEGER + 1, true]) {
    refusal(() => reportedUsage({ model: "m", inputTokens: bad, outputTokens: 1 }), 400, `the usage gives inputTokens: ${NEED} is needed (got ${typeof bad === "string" ? JSON.stringify(bad) : String(bad)})`);
  }
  refusal(() => reportedUsage({ model: "m", inputTokens: 1, outputTokens: 1, reasoningTokens: -5 }), 400, `the usage gives reasoningTokens: ${NEED} is needed (got -5)`);
  const COST = "a number from 0 to 1000000000000000 is needed";
  refusal(() => reportedUsage({ model: "m", inputTokens: 1, outputTokens: 1, costUsd: "0.04" }), 400, `the usage gives costUsd: ${COST} (got "0.04")`);
  refusal(() => reportedUsage({ model: "m", inputTokens: 1, outputTokens: 1, costUsd: -0.01 }), 400, `the usage gives costUsd: ${COST} (got -0.01)`);
  // Past the most a cost may be: kept as given, it would make a sum that is no number a line can print. A cost of exactly the most is kept.
  refusal(() => reportedUsage({ model: "m", inputTokens: 1, outputTokens: 1, costUsd: 1e300 }), 400, `the usage gives costUsd: ${COST} (got 1e+300)`);
  assert.equal(reportedUsage({ model: "m", inputTokens: 1, outputTokens: 1, costUsd: 1e15 }).costUsd, 1e15);
});

test("a report with a usage: the row of the attempt keeps it as it was given, beside what was measured; a report without one keeps null", async (t) => {
  const r = rig(t);
  const said = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.set(r.t0 + 2 * MINUTE);
  r.write(said);
  const done = await r.queue.complete(said.id, r.report(said), USAGE);
  assert.equal(done.status, "done");
  const row = r.attempts()[0];
  assert.deepEqual([row.attempt, row.outcome, row.startedAt, row.wallMs, row.error], [1, "done", iso(r.t0), 2 * MINUTE, null], "what the kernel measured is as it was");
  assert.deepEqual(JSON.parse(String(row.reported)), USAGE, "and what the worker said stands apart, in its own column");

  const silent = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(silent);
  await r.queue.complete(silent.id, r.report(silent));
  assert.equal(r.attempts().find((one) => one.jobId === silent.id)?.reported, null, "a report without a usage is no error, and reports nothing");
});

test("a reason reports no usage: the attempt fails with nothing on its row", (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.fail(job.id, "the source did not answer");
  assert.deepEqual([r.attempts()[0].outcome, r.attempts()[0].reported], ["failed", null]);
});

test("a usage of another shape, given by a program: refused before anything is looked at, and the lease stays", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  // Empty: the report would be refused for its file, were the usage not refused first.
  r.write(job, " \n");
  const wrong = { ...USAGE, inputTokens: -1 } as ReportedUsage;
  await refused(() => r.queue.complete(job.id, r.report(job), wrong), 400, `the usage gives inputTokens: ${NEED} is needed (got -1)`);
  assert.deepEqual([r.queue.get(job.id)?.status, r.attempts()[0].outcome, r.attempts()[0].reported], ["leased", "running", null]);
  assert.equal(r.kinds().at(-1), "job.leased", "no event of an end was written");
});

test("a report that comes for a job cancelled while it ran: the attempt ends cancelled, and the usage it brought stays on its row", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.cancel(job.id);
  r.write(job);
  await refused(() => r.queue.complete(job.id, r.report(job), USAGE), 409, `${job.id} was cancelled by the operator while it ran`);
  const row = r.attempts()[0];
  assert.deepEqual([row.outcome, JSON.parse(String(row.reported))], ["cancelled", USAGE], "the harness counted the tokens either way");
});

test("a report that is late keeps nothing: the attempt had ended, and no usage is written on the row of an attempt that is over", async (t) => {
  const validators = createValidatorRegistry();
  const r = rig(t, { queue: { validators } });
  validators.set("writer", () => {
    r.world.clock.advance(31 * MINUTE);
    return [];
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  await refused(() => r.queue.complete(job.id, r.report(job), USAGE), 409, `${job.id} is queued: its lease ran out while the report was checked`);
  assert.deepEqual([r.attempts()[0].outcome, r.attempts()[0].reported], ["lease-expired", null]);
});

test("an accept step that refuses undoes the whole transaction: the job stays leased, and the usage is not kept", async (t) => {
  const s = rig(t, { queue: { acceptSteps: [() => { throw new Refusal(409, "the report names no source"); }] } });
  const job = s.task();
  s.queue.leaseNext({ worker: "ann" });
  s.write(job);
  await refused(() => s.queue.complete(job.id, s.report(job), USAGE), 409, /the report names no source/);
  assert.deepEqual([s.queue.get(job.id)?.status, s.attempts()[0].outcome, s.attempts()[0].reported], ["leased", "running", null]);
});
