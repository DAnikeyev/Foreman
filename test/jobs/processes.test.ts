// What shows only with more than one process on one ledger: two queues never hand one job to both
// (§6.2.4), workers in other processes still alternate between ticks and tasks, because the kind
// leased last is kept in the ledger and in no process, and a worker whose process is stopped while it
// holds a job loses it when its lease runs out and not before (§6.2.7).
//
// Every child is Node itself, with no window and no shell, on the folder and the clock of the test's
// world: nothing here waits for a real interval.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { iso, recentEvents } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { runNode, until } from "../core/helpers/world.ts";
import { MINUTE, rig } from "./helpers/queue.ts";

const CORE = new URL("../../src/core/index.ts", import.meta.url).href;
const JOBS = new URL("../../src/jobs/index.ts", import.meta.url).href;

/** What every child begins with: the company of the test's world, a queue on it, and the clock of that world. */
const OPEN = `
const { closeCtx, openCtx } = await import(process.env.FOREMAN_TEST_CORE);
const { createQueue } = await import(process.env.FOREMAN_TEST_JOBS);
const ctx = openCtx(process.env.FOREMAN_TEST_ROOT, { clock: () => Number(process.env.FOREMAN_TEST_NOW) });
const queue = createQueue(ctx);
const worker = process.env.FOREMAN_TEST_WORKER;
const answer = (value) => {
  closeCtx(ctx);
  process.stdout.write(JSON.stringify(value) + "\\n");
};
`;

/** A worker in a process of its own: it leases what is ready, one transaction a lease, until nothing is. */
const TAKER = `${OPEN}
const taken = [];
for (;;) {
  const job = queue.leaseNext({ worker });
  if (job === null) break;
  taken.push(job.id);
}
answer({ taken });
`;

/** A worker that comes once: it takes what is ready, and what is not ready it asks for by id, to be told why not. */
const ONCE = `${OPEN}
const job = queue.leaseNext({ worker });
let byId = null;
if (job === null) {
  try {
    queue.lease(process.env.FOREMAN_TEST_JOB, worker);
    byId = "leased";
  } catch (error) {
    byId = [error.status, error.message];
  }
}
answer({ taken: job === null ? null : job.id, byId });
`;

/** The same, after a sweep of the leases that ran out. */
const SWEEP = `${OPEN}
const ended = queue.expire();
const job = queue.leaseNext({ worker });
answer({ ended, taken: job === null ? null : job.id });
`;

/** A worker that reports the file it is given as accepted, and says what came of it. */
const REPORT = `${OPEN}
try {
  const done = await queue.complete(process.env.FOREMAN_TEST_JOB, process.env.FOREMAN_TEST_FILE);
  answer({ status: done.status });
} catch (error) {
  answer({ status: null, refused: [error.status, error.message] });
}
`;

/** A worker that leases once, says so, and does not come back: it stays until it is stopped. */
const HOLDER = `${OPEN}
const job = queue.leaseNext({ worker });
if (job === null) {
  answer({ taken: null });
} else {
  process.stdout.write("held " + job.id + "\\n");
  setTimeout(() => {}, 60000);
}
`;

interface Env {
  root: string;
  now: number;
  worker: string;
  job?: string;
}

const envOf = (env: Env): Record<string, string> => ({
  FOREMAN_TEST_CORE: CORE,
  FOREMAN_TEST_JOBS: JOBS,
  FOREMAN_TEST_ROOT: env.root,
  FOREMAN_TEST_NOW: String(env.now),
  FOREMAN_TEST_WORKER: env.worker,
  ...(env.job === undefined ? {} : { FOREMAN_TEST_JOB: env.job }),
});

/** Runs `code` in a process of its own and gives the one JSON line it answered with. */
async function ask(code: string, env: Record<string, string>, what: string): Promise<unknown> {
  const answer = await runNode(["--input-type=module", "--eval", code], { env });
  assert.equal(answer.err, "", `${what}: the child wrote nothing to stderr`);
  assert.equal(answer.code, 0, `${what}: the child ended well`);
  return JSON.parse(answer.out);
}

/** Starts `code`, waits until it says what it holds, stops it by its handle, and gives what it said. */
async function stoppedHolding(code: string, env: Record<string, string>, t: TestContext): Promise<string> {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", code], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  let closed = false;
  const gone = new Promise<void>((resolve) =>
    child.once("close", () => {
      closed = true;
      resolve();
    }),
  );
  let said = "";
  let complained = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    said += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    complained += text;
  });
  t.after(async () => {
    // Wherever the test stopped, and in this order: Windows removes no file that a process still holds.
    child.kill();
    await gone;
  });
  await until(() => said.includes("held") || closed, "the worker to hold a job");
  assert.equal(closed, false, `the worker ended before it held a job: ${complained}`);
  // By its handle, never by a name.
  child.kill();
  await gone;
  assert.equal(complained, "", "the worker wrote nothing to stderr");
  return said;
}

test("32. two queues on one ledger never hand one job to both", (t) => {
  const r = rig(t);
  // A second context is what another process is: it reads what the first wrote, and nothing of what it keeps.
  const other = createQueue(r.world.reopen());
  const queues = [r.queue, other];
  const ticks = Array.from({ length: 10 }, () => r.tick());
  const tasks = Array.from({ length: 10 }, () => r.task());
  const handed: string[] = [];
  // Asked in turn, as two workers that come back for the next job.
  for (let round = 0; round < 10; round += 1) {
    for (const [index, queue] of queues.entries()) {
      const job = queue.leaseNext({ worker: index === 0 ? "ann" : "ben" });
      if (job !== null) handed.push(job.id);
    }
  }
  assert.equal(handed.length, 20, "every job was handed out");
  assert.equal(new Set(handed).size, 20, "and each to one worker only");
  assert.deepEqual([...handed].sort(), [...ticks, ...tasks].map((job) => job.id).sort());
  assert.deepEqual([r.queue.list({ status: "queued" }).length, r.queue.list({ status: "leased" }).length], [0, 20]);
  assert.equal(r.attempts().length, 20, "one attempt a job");

  // The same job asked for by both at once: one lease, and one refusal.
  const later = r.task();
  assert.equal(other.lease(later.id, "ben").leasedBy, "ben");
  refusal(() => r.queue.lease(later.id, "ann"), 409, `${later.id} cannot be leased now: it is leased by ben`);
  assert.equal(r.attempts().length, 21, "the refused lease spent no attempt");
});

test("workers in other processes lease from one ledger at once: no job is handed to two, none is lost, and the kinds alternate", async (t) => {
  const r = rig(t);
  // The ticks are an hour older: were it not for the rule of §6.2.4 every tick would go before any task.
  const ticks = Array.from({ length: 24 }, () => r.tick());
  r.world.clock.advance(60 * MINUTE);
  const tasks = Array.from({ length: 24 }, () => r.task());
  const kindOf = new Map([...ticks, ...tasks].map((job) => [job.id, job.kind]));
  const workers = ["ann", "ben", "cy"];
  const answers = await Promise.all(workers.map((worker) => runNode(["--input-type=module", "--eval", TAKER], { env: envOf({ root: r.world.root, now: r.world.clock.now(), worker }) })));
  const handed = answers.flatMap((answer, index) => {
    assert.equal(answer.err, "", `${workers[index]} wrote nothing to stderr`);
    assert.equal(answer.code, 0, `${workers[index]} ended well`);
    return (JSON.parse(answer.out) as { taken: string[] }).taken;
  });
  assert.equal(handed.length, 48, "every job was handed out");
  assert.equal(new Set(handed).size, 48, "and each to one worker only");
  assert.deepEqual([...handed].sort(), [...kindOf.keys()].sort(), "and none was lost");
  assert.equal(r.queue.list({ status: "queued" }).length, 0);
  const attempts = r.attempts();
  assert.equal(attempts.length, 48, "one attempt a job");
  assert.ok(attempts.every((row) => row.outcome === "running" && workers.includes(String(row.worker))), "each leased by one of the three, and none reported");

  // The leases alternate through the whole log, whichever process made each: nothing a process keeps says which kind goes next.
  const leased = recentEvents(r.world.ctx.ledger, 500).filter((one) => one.kind === "job.leased").reverse();
  assert.deepEqual(
    leased.map((one) => kindOf.get(String(one.message).split(" ")[0])),
    Array.from({ length: 24 }, () => ["tick", "task"]).flat(),
  );
});

test("a worker's process that is stopped while it holds a job: the job stays with it until its lease runs out, and then another takes it, with the attempt counted", async (t) => {
  const r = rig(t);
  const task = r.task();
  const at = (minutes: number, worker: string): Record<string, string> => envOf({ root: r.world.root, now: r.t0 + minutes * MINUTE, worker, job: task.id });
  const one = (): Job => r.queue.get(task.id) as Job;

  assert.equal(await stoppedHolding(HOLDER, at(0, "ann"), t), `held ${task.id}\n`);
  assert.deepEqual([one().status, one().leasedBy, one().leaseUntil, one().attempts], ["leased", "ann", iso(r.t0 + 30 * MINUTE), 1]);
  assert.deepEqual(r.queue.list({ status: "queued" }), [], "nothing else is ready, and this one is not");

  // A minute before the lease runs out: the job is not ready, and by id the worker is told who holds it.
  assert.deepEqual(await ask(ONCE, at(29, "ben"), "a worker that comes early"), { taken: null, byId: [409, `${task.id} cannot be leased now: it is leased by ann`] });
  assert.equal(one().attempts, 1, "a refusal spent no attempt");

  // The moment it runs out: the sweep ends the lease, and the job waits out its backoff like any failed attempt.
  assert.deepEqual(await ask(SWEEP, at(30, "cy"), "a worker at the moment the lease runs out"), { ended: 1, taken: null });
  const out = one();
  assert.deepEqual([out.status, out.attempts, out.availableAt, out.leasedBy, out.leaseUntil, out.error], ["queued", 1, iso(r.t0 + 31 * MINUTE), null, null, "after 1 attempt: the lease ran out"]);
  assert.deepEqual(
    r.attempts().map((row) => [row.attempt, row.worker, row.outcome, row.startedAt, row.endedAt, row.wallMs]),
    [[1, "ann", "lease-expired", iso(r.t0), iso(r.t0 + 30 * MINUTE), 30 * MINUTE]],
    "the attempt ended when the lease ran out, and not when somebody noticed",
  );
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued"]);

  // Out of the backoff: the next worker takes it, and its lease starts a second attempt.
  assert.deepEqual(await ask(ONCE, at(31, "ben"), "a worker out of the backoff"), { taken: task.id, byId: null });
  assert.deepEqual([one().status, one().leasedBy, one().leaseUntil, one().attempts], ["leased", "ben", iso(r.t0 + 61 * MINUTE), 2]);

  // The worker that holds the job now reports from a process of its own too: the report is accepted there and ends the second attempt.
  r.write(task);
  assert.deepEqual(await ask(REPORT, { ...at(40, "ben"), FOREMAN_TEST_FILE: r.report(task) }, "the worker that reports"), { status: "done" });
  assert.deepEqual(
    r.attempts().map((row) => [row.worker, row.outcome]),
    [["ann", "lease-expired"], ["ben", "done"]],
  );
});
