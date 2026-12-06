// A headless transport with a fake for the program it starts (§6.12): how it takes a job and starts
// the child. Tests 5, 10, 11, 13, 14, 15 and 30 of section 7.7, and what the loop does between two
// looks. The child is a fake here, and no program runs: how the attempt of a job ends is in
// attempt.test.ts, and a real child in headless-process.test.ts.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { DEFAULT_QUEUE_LIMITS } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { until } from "../core/helpers/world.ts";
import { countingLooks, jobStarted, LEASE, MINUTE, promptFile, promptWritten, rig, start, STOPPED, writesAndEnds } from "./helpers/rig.ts";
import { FAKE_PID as PID } from "./helpers/spawner.ts";

test("5. a ready job is leased at once as a worker named by the transport; the prompt file holds the whole prompt; the child was started in cwd with env, and with windowsHide and no shell", async (t) => {
  const r = rig(t);
  const job = r.task();
  const counted = countingLooks(r);
  const { handle, spawn } = start(r, { cwd: "work", env: { FROM_TRANSPORT: "transport", ONLY_TRANSPORT: "1" } }, { ctx: counted.ctx });

  // The first look comes at the start: a job that waits is taken, and no look is waited for.
  assert.equal(spawn.starts.length, 1);
  const leased = r.queue.get(job.id);
  assert.deepEqual([leased?.status, leased?.leasedBy, leased?.attempts, leased?.leaseUntil], ["leased", "cli", 1, iso(r.t0 + LEASE)], "a worker named by the id of the transport");
  assert.equal(r.kinds().join(","), "job.created,job.leased");

  // The prompt goes through a file, and whole.
  assert.deepEqual([existsSync(promptFile(r, job)), promptWritten(r, job)], [true, job.prompt]);

  // 15. The placeholders: {node}, {root}, {promptFile}, {prompt} and {job} are filled in the arguments.
  const first = spawn.starts[0];
  assert.equal(first?.file, "program", "the program is the first of the command, and the arguments the rest");
  assert.deepEqual(first?.args, ["--prompt-file", promptFile(r, job), "--job", job.id, "--root", r.world.ctx.root, "--prompt", job.prompt]);

  // The child runs in cwd, the `cwd` of the file under the root, with the `env` of the transport added to the environment.
  assert.equal(first?.options.cwd, r.file("work"));
  assert.deepEqual([first?.options.env.FROM_TRANSPORT, first?.options.env.ONLY_TRANSPORT], ["transport", "1"]);
  assert.equal(Object.keys(first?.options.env ?? {}).some((key) => key.toLowerCase() === "path"), true, "the environment the transport was given is there: process.env, as none was given");
  // With no window and no shell, whatever the spawner is: a fake sees them too.
  assert.deepEqual([first?.options.windowsHide, first?.options.shell], [true, false]);

  // 16. While the child runs, the state says so.
  assert.deepEqual(handle.state(), { id: "cli", running: [{ jobId: job.id, attempt: 1, pid: PID, startedAt: iso(r.t0) }], lastExit: null, lastError: null });
});

test("30. the env of the deps reaches the child under the env of the transport", async (t) => {
  const r = rig(t);
  r.task();
  const { spawn } = start(
    r,
    { env: { FROM_TRANSPORT: "transport", ONLY_TRANSPORT: "1" } },
    // What the composition root gives, in the place of process.env.
    { env: { FROM_DEPS: "deps", FROM_TRANSPORT: "deps", ONLY_DEPS: "1" } },
  );
  await until(() => spawn.starts.length === 1, "the child to be started");
  assert.deepEqual(spawn.starts[0]?.options.env, { FROM_DEPS: "deps", FROM_TRANSPORT: "transport", ONLY_DEPS: "1", ONLY_TRANSPORT: "1" });
});

test("15. the command is the file's own: {node} is the running node, and an argument that holds no placeholder is as it is", async (t) => {
  const r = rig(t);
  const job = r.task();
  const command = ["{node}", "worker.ts", "--", "a b", "", '{"mode":"fast"}', "{node}/{job}/{root}"];
  const { spawn } = start(r, { command });
  await until(() => spawn.starts.length === 1, "the child to be started");
  const node = process.execPath;
  assert.deepEqual([spawn.starts[0]?.file, spawn.starts[0]?.args], [node, ["worker.ts", "--", "a b", "", '{"mode":"fast"}', `${node}/${job.id}/${r.world.ctx.root}`]]);
});

test("a job queued while the transport runs is taken at once, with no look waited for: the queue tells of a change in this process", async (t) => {
  const r = rig(t);
  const inBackoff = r.task();
  r.queue.lease(inBackoff.id, "ann");
  r.queue.fail(inBackoff.id, "later");
  const counted = countingLooks(r);
  // A sleep that never ends, and a look so long that none comes by itself after the first.
  const { spawn } = start(r, {}, { ctx: counted.ctx, lookMs: 3_600_000, sleep: () => new Promise<void>(() => undefined) });
  assert.deepEqual([spawn.starts.length, r.queue.get(inBackoff.id)?.status], [0, "queued"], "a job in its backoff is not ready, and nothing else waits");

  const queued = r.task();
  await until(() => spawn.starts.length === 1, "the job queued while the transport runs to be taken");
  assert.equal(jobStarted(spawn.starts[0]?.args ?? []), queued.id);
  // By the telling of the queue alone: no look of the clock could come, with a sleep that never ends.
  assert.equal(counted.looks() >= 2, true);
});

test("a job that only the clock made ready is taken at the next look", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.lease(job.id, "ann");
  r.queue.fail(job.id, "later");
  const counted = countingLooks(r);
  // No sleep of a test: the real timer of a look, short.
  const { spawn } = start(r, {}, { ctx: counted.ctx, lookMs: 20, sleep: undefined });
  const before = counted.looks();
  await until(() => counted.looks() >= before + 3, "three looks to pass");
  assert.equal(spawn.starts.length, 0, "the backoff keeps the job from being leased");

  r.clock.advance(MINUTE);
  await until(() => spawn.starts.length === 1, "the job to be taken at a look after its backoff");
  assert.equal(jobStarted(spawn.starts[0]?.args ?? []), job.id);
  assert.equal(r.queue.get(job.id)?.attempts, 2, "as its second attempt");
});

test("10. concurrency 2: two children at once, and the third when one is gone", async (t) => {
  const r = rig(t);
  const jobs = [r.task(), r.task(), r.task()];
  const { handle, spawn } = start(r, { concurrency: 2 });
  await until(() => spawn.starts.length === 2, "two children to be started");
  assert.deepEqual(spawn.starts.map((one) => jobStarted(one.args)), [jobs[0]?.id, jobs[1]?.id], "the two oldest");
  assert.equal(r.queue.get(jobs[2]?.id ?? "")?.status, "queued", "the third waits for a free place");

  // The first writes its report and ends: its place is free, and the third starts while the second still runs.
  r.write(jobs[0] as Job);
  spawn.starts[0]?.child.exit(0);
  await until(() => spawn.starts.length === 3, "the third child to be started");
  assert.equal(jobStarted(spawn.starts[2]?.args ?? []), jobs[2]?.id);
  assert.deepEqual([spawn.starts[1]?.child.stops, handle.state().running.length], [0, 2], "the second was not touched, and two run");

  // The third was started before the fake program knew what to do: it is ended by hand, as the second is.
  r.write(jobs[1] as Job);
  spawn.starts[1]?.child.exit(0);
  r.write(jobs[2] as Job);
  spawn.starts[2]?.child.exit(0);
  await until(() => jobs.every((job) => r.queue.get(job.id)?.status === "done"), "every job to be done");
  assert.deepEqual(r.attempts().map((row) => [row.jobId, row.outcome]), jobs.map((job) => [job.id, "done"]));
});

test("11. a tick and a task ready: through the transport they alternate", async (t) => {
  const r = rig(t);
  const tick = r.tick();
  const task = r.task();
  const { spawn } = start(r);
  await until(() => spawn.starts.length === 1, "the first child to be started");
  assert.equal(jobStarted(spawn.starts[0]?.args ?? []), tick.id, "nothing was ever leased, so the tick goes first (§6.2.4)");

  r.write(tick);
  spawn.starts[0]?.child.exit(0);
  await until(() => spawn.starts.length === 2, "the second child to be started");
  assert.equal(jobStarted(spawn.starts[1]?.args ?? []), task.id, "and then the kind that was not leased last");

  r.write(task);
  spawn.starts[1]?.child.exit(0);
  await until(() => r.queue.get(task.id)?.status === "done", "the task to be done");
  assert.deepEqual([r.queue.get(tick.id)?.status, r.kinds().filter((kind) => kind === "job.leased").length], ["done", 2]);
});

test("13. a leftover: a job leased under the transport's id with no child is failed at the start with the server stopped during the job, and is taken again after its backoff", async (t) => {
  const r = rig(t);
  const leftover = r.task();
  const foreign = r.task();
  const ready = r.task();
  // What a server that was killed left: leases under the transport's id, and nobody running them.
  r.queue.lease(leftover.id, "cli");
  r.queue.lease(foreign.id, "ann");
  const it = start(r);

  // Ended at the start, before anything is leased (J5): the job goes back with a backoff.
  assert.deepEqual([r.queue.get(leftover.id)?.status, r.queue.get(leftover.id)?.attempts, r.queue.get(leftover.id)?.availableAt], ["queued", 1, iso(r.t0 + MINUTE)]);
  assert.equal(r.queue.get(leftover.id)?.error, `after 1 attempt: ${STOPPED}`);
  assert.deepEqual(r.attempts().map((row) => [row.jobId, row.worker, row.outcome, row.error]), [[leftover.id, "cli", "failed", STOPPED], [foreign.id, "ann", "running", null], [ready.id, "cli", "running", null]]);
  assert.equal(it.lines.some((line) => line.includes(`${leftover.id}: a lease that an earlier process left is ended`)), true);
  // A lease under another name is not this transport's to end.
  assert.deepEqual([r.queue.get(foreign.id)?.status, r.queue.get(foreign.id)?.leasedBy, r.queue.get(foreign.id)?.error], ["leased", "ann", null]);
  // The job that was ready is taken as usual.
  assert.deepEqual([it.spawn.starts.map((one) => jobStarted(one.args)), it.handle.state().lastError], [[ready.id], STOPPED]);

  // The backoff over, the leftover is taken again: its second attempt, from the prompt file of that attempt.
  writesAndEnds(r, it.spawn);
  r.write(ready);
  it.spawn.starts[0]?.child.exit(0);
  r.clock.advance(MINUTE);
  await until(() => r.queue.get(leftover.id)?.status === "done", "the leftover to be done by its second attempt");
  assert.deepEqual([r.queue.get(leftover.id)?.attempts, r.queue.get(leftover.id)?.error], [2, null]);
  // The first attempt was never the transport's, and it wrote no prompt file for it; the second is, from the file of that attempt.
  assert.deepEqual([existsSync(promptFile(r, leftover, 1)), existsSync(promptFile(r, leftover, 2)), promptWritten(r, leftover, 2)], [false, true, leftover.prompt]);
});

test("a leftover on its last attempt is failed for good at the start", async (t) => {
  const r = rig(t, { queue: { limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 1 }) } });
  const last = r.task();
  r.queue.lease(last.id, "cli");
  const counted = countingLooks(r);
  const { handle, spawn } = start(r, {}, { ctx: counted.ctx });
  assert.deepEqual([r.queue.get(last.id)?.status, r.queue.get(last.id)?.doneAt, r.queue.get(last.id)?.error], ["failed", iso(r.t0), `after 1 attempt: ${STOPPED}`]);
  assert.deepEqual(r.kinds().slice(-1), ["job.failed"]);

  const looks = counted.looks();
  r.clock.advance(60 * MINUTE);
  await until(() => counted.looks() >= looks + 3, "three looks to pass");
  assert.deepEqual([spawn.starts.length, handle.state().running.length, handle.state().lastError], [0, 0, STOPPED]);
});

test("14. a job cancelled while its child runs: the child is stopped within a look, and the job ends cancelled", async (t) => {
  const r = rig(t);
  const job = r.task();
  const { handle, spawn } = start(r);
  await until(() => spawn.starts.length === 1, "the child to be started");
  const child = spawn.starts[0]?.child;

  r.queue.cancel(job.id);
  assert.equal(r.queue.get(job.id)?.status, "leased", "the operator cannot stop a child by hand: the cancellation is asked for (§6.2.9)");
  await until(() => child?.stops === 1, "the child to be stopped by its handle within a look");
  await until(() => r.queue.get(job.id)?.status === "cancelled", "the job to end cancelled");

  const reason = 'the worker program "Worker program" was stopped: the operator cancelled the job';
  assert.deepEqual([r.queue.get(job.id)?.error, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.leasedBy], [null, 1, null]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["cancelled", reason]]);
  // Asked for while the transport held the job, then ended.
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.cancelled", "job.cancelled"]);
  assert.deepEqual([handle.state().running.length, handle.state().lastExit?.code, spawn.starts.length], [0, null, 1], "and it is never started again");
});
