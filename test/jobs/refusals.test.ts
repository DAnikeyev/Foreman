// The refusals a report met, on the row of the attempt that runs (§6.2.8, D100), and the attempts of a
// job as the areas read them. A refusal changes nothing else: no event is written, no listener is told,
// and the job and its attempt are as they were.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { execute, iso, Refusal } from "../../src/core/index.ts";
import { attemptsOf, createValidatorRegistry, MOST_REFUSALS, REFUSED_CHARS } from "../../src/jobs/index.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";
import type { Rig } from "./helpers/queue.ts";

const NOTHING = { all: 0, last: [] };

/** A file under the root of the world. */
const fileOf = (r: Rig, path: string): string => join(r.world.root, ...path.split("/"));

test("each refusal a report met is kept on the row of the attempt that runs, with the message the worker got; and nothing else changes", async (t) => {
  const validators = createValidatorRegistry();
  // The validator refuses one report: the next is looked at by the write-set check alone.
  let looked = 0;
  validators.set("writer", (input) => (looked++ === 0 ? [`${input.files[0]?.path}: it names no source`] : []));
  const r = rig(t, { queue: { validators } });
  let told = 0;
  r.queue.onChange(() => {
    told += 1;
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  const before = r.messages();
  const report = r.report(job);
  const lead = `${job.id} is not accepted: `;
  const first = `${lead}"company/elsewhere.md" is not a file the job names. Write ${report}, and report one of them`;
  // 1. A file the job does not name.
  await refused(() => r.queue.complete(job.id, "company/elsewhere.md"), 409, first);
  r.world.clock.advance(MINUTE);
  // 2. A usage of another shape: its message has not the lead of the acceptance, and the row keeps it as the worker got it.
  await refused(() => r.queue.complete(job.id, report, { model: "m" } as never), 400, "the usage needs inputTokens: a whole number, 0 or more");
  // 3. The report missing.
  await refused(() => r.queue.complete(job.id, report), 409, `${lead}${report}: missing`);
  // 4. What the validator says.
  r.write(job);
  await refused(() => r.queue.complete(job.id, report), 409, `${lead}${report}: it names no source`);
  // 5. A file added beside the report while the job is held (§6.2.8), and taken away again.
  const beside = `company/reports/writer/${job.id}-notes.md`;
  writeFileSync(fileOf(r, beside), "Notes.\n");
  await refused(() => r.queue.complete(job.id, report), 409, `${lead}changed while the job was held, outside the files it names: ${beside}. Take it away, then report again`);
  rmSync(fileOf(r, beside));

  const rows = attemptsOf(r.world.ctx.ledger, job.id);
  assert.deepEqual([rows.length, rows[0]?.outcome, rows[0]?.refusals.all, rows[0]?.refusals.last.length], [1, "running", 5, 5], "every refusal, on the one attempt that runs");
  assert.deepEqual(rows[0]?.refusals.last.map((one) => one.message), [
    first,
    "the usage needs inputTokens: a whole number, 0 or more",
    `${lead}${report}: missing`,
    `${lead}${report}: it names no source`,
    `${lead}changed while the job was held, outside the files it names: ${beside}. Take it away, then report again`,
  ]);
  // When each came: the first at the moment of the lease, the rest a minute later.
  assert.deepEqual([rows[0]?.refusals.last[0]?.at, rows[0]?.refusals.last[1]?.at], [iso(r.t0), iso(r.t0 + MINUTE)]);
  // Nothing else: no event, no listener told, the job and its attempt as they were.
  assert.deepEqual(r.messages(), before);
  assert.equal(told, 2, "the task was queued and leased; a refusal tells nobody");
  const held = r.queue.get(job.id);
  assert.deepEqual([held?.status, held?.attempts, held?.leasedBy, held?.error, held?.result], ["leased", 1, "ann", null, null]);
  // Reported well at last: the attempt ends with its refusals on its row.
  assert.equal((await r.queue.complete(job.id, report)).status, "done");
  const ended = attemptsOf(r.world.ctx.ledger, job.id)[0];
  assert.deepEqual([ended?.outcome, ended?.endedAt, ended?.refusals.all], ["done", iso(r.t0 + MINUTE), 5]);
});

test("a refusal an accept step makes is kept too, once what the step wrote is undone; and a fault that is no refusal keeps nothing", async (t) => {
  let fault = false;
  const r = rig(t, {
    queue: {
      acceptSteps: [
        (input) => {
          input.openTodo({ title: "A to-do the step opened", origin: "report", parentId: input.job.id });
        },
        () => {
          if (fault) throw new TypeError("a module is broken");
          throw new Refusal(409, 'section "Follow-ups": the line names no role');
        },
      ],
    },
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  const before = r.kinds().length;
  // The step threw its own refusal, and it is thrown on as it is: the row keeps it as the worker got it, and puts no lead of its own before it.
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, 'section "Follow-ups": the line names no role');
  assert.deepEqual(attemptsOf(r.world.ctx.ledger, job.id)[0]?.refusals, {
    all: 1,
    last: [{ at: iso(r.t0), message: 'section "Follow-ups": the line names no role' }],
  });
  assert.equal(r.kinds().length, before, "what the step wrote is undone; the refusal is on the row of the attempt and nowhere else");
  // A fault of a module is not a refusal of the report: it is thrown as it is, and it keeps nothing.
  fault = true;
  await assert.rejects(r.queue.complete(job.id, r.report(job)), TypeError);
  assert.equal(attemptsOf(r.world.ctx.ledger, job.id)[0]?.refusals.all, 1);
});

test("a job no worker holds keeps nothing: a report that is late, one for a job that is done, and one that names no job", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  // The lease is thirty minutes: it runs out before the report comes.
  r.world.clock.advance(31 * MINUTE);
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is queued, not leased: take it first with "foreman tick next --as <your worker name>"`);
  assert.deepEqual(attemptsOf(r.world.ctx.ledger, job.id)[0]?.refusals, NOTHING, "a report that is late keeps nothing, as it keeps no usage");
  assert.equal(r.attempts()[0]?.refusals, null);
  // Taken again, a minute of backoff later, and reported well; a second report for it is refused and keeps nothing.
  r.world.clock.advance(MINUTE);
  r.queue.leaseNext({ worker: "ben" });
  assert.equal((await r.queue.complete(job.id, r.report(job))).status, "done");
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is done, not leased: take it first with "foreman tick next --as <your worker name>"`);
  assert.deepEqual(attemptsOf(r.world.ctx.ledger, job.id).map((one) => one.refusals.all), [0, 0]);
  // A job that is not there.
  await refused(() => r.queue.complete("j-nowhere", "company/reports/writer/j-nowhere.md"), 404, "no job j-nowhere");
  assert.deepEqual(r.attempts().map((one) => one.refusals), [null, null]);
});

test("the last twenty are kept, and how many in all; a message is kept to its beginning, two thousand characters", async (t) => {
  const long = "x".repeat(REFUSED_CHARS + 300);
  const validators = createValidatorRegistry();
  let said = 0;
  validators.set("writer", () => {
    said += 1;
    // The long message is the twentieth: it is among the last twenty that are kept.
    return [said === MOST_REFUSALS ? long : `problem ${said}`];
  });
  const r = rig(t, { queue: { validators } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  for (let at = 0; at < MOST_REFUSALS + 5; at += 1) await refused(() => r.queue.complete(job.id, r.report(job)), 409, /^j-1 is not accepted: /);
  const kept = attemptsOf(r.world.ctx.ledger, job.id)[0]?.refusals;
  if (kept === undefined) assert.fail("the attempt is there");
  assert.deepEqual([kept.all, kept.last.length, kept.last[0]?.message, kept.last.at(-1)?.message], [MOST_REFUSALS + 5, MOST_REFUSALS, `${job.id} is not accepted: problem 6`, `${job.id} is not accepted: problem 25`]);
  const cutLine = kept.last.find((one) => one.message.includes("xxxx"));
  // The row keeps the beginning of the message as the worker got it, the lead among it.
  assert.equal(cutLine?.message, `${job.id} is not accepted: ${long}`.slice(0, REFUSED_CHARS));
});

test("attemptsOf: the attempts of a job, the first first, each with who took it, how long it ran and how it ended; a row written by hand reads as it can", async (t) => {
  const r = rig(t);
  const job = r.task();
  const other = r.task();
  assert.deepEqual(attemptsOf(r.world.ctx.ledger, job.id), []);
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(2 * MINUTE);
  r.queue.fail(job.id, "no source");
  r.world.clock.advance(5 * MINUTE);
  r.queue.leaseNext({ worker: "ben" });
  r.write(job);
  r.world.clock.advance(3 * MINUTE);
  const ledger = r.world.ctx.ledger;
  assert.deepEqual(attemptsOf(ledger, job.id), [
    { attempt: 1, worker: "ann", startedAt: iso(r.t0), endedAt: iso(r.t0 + 2 * MINUTE), wallMs: 2 * MINUTE, outcome: "failed", error: "no source", refusals: NOTHING },
    { attempt: 2, worker: "ben", startedAt: iso(r.t0 + 7 * MINUTE), endedAt: null, wallMs: null, outcome: "running", error: null, refusals: NOTHING },
  ]);
  assert.deepEqual(attemptsOf(ledger, other.id), [], "another job's attempts are not this job's");
  // What a hand wrote in the column is read as it can: what is no shape the queue wrote is none.
  execute(ledger, "UPDATE job_attempts SET refusals = ? WHERE jobId = ? AND attempt = 2", ["{not json", job.id]);
  assert.deepEqual(attemptsOf(ledger, job.id)[1]?.refusals, NOTHING);
  execute(ledger, "UPDATE job_attempts SET refusals = ? WHERE jobId = ? AND attempt = 2", [JSON.stringify({ all: 7, last: [{ at: iso(r.t0), message: "kept" }, "no note"] }), job.id]);
  assert.deepEqual(attemptsOf(ledger, job.id)[1]?.refusals, { all: 7, last: [{ at: iso(r.t0), message: "kept" }] });
  assert.equal((await r.queue.complete(job.id, r.report(job))).status, "done");
});
