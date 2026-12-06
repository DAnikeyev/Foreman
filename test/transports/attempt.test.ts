// A headless transport with a fake for the program it starts (§6.12): how the attempt of a job ends,
// by what the child did and by what the transport or the operator asked for. Tests 6, 7, 8, 9, 12 and
// 16 of section 7.7. The child is a fake here, and no program runs: how a job is taken is in
// headless.test.ts, and a real child in headless-process.test.ts.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { countingLooks, LEASE, MINUTE, rig, said, start, startedJob, STOPPED, stopped, writesAndEnds } from "./helpers/rig.ts";
import { FAKE_PID as PID } from "./helpers/spawner.ts";

test("6. the child writes the report and exits 0 without reporting: the transport reports for it, and the job is done", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r);
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(job.id)?.status === "done", "the transport to report for the child");

  const done = r.queue.get(job.id);
  assert.deepEqual([done?.status, done?.attempts, done?.leasedBy, done?.error], ["done", 1, null, null]);
  // The report is the first file the job names.
  assert.deepEqual(done?.result, { file: r.report(job), bytes: statSync(r.file(r.report(job))).size, todos: [] });
  assert.deepEqual(r.attempts().map((row) => [row.jobId, row.attempt, row.worker, row.outcome, row.error]), [[job.id, 1, "cli", "done", null]]);
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.done"], "the report was made once, and nothing failed");
  assert.deepEqual([it.handle.state().running.length, it.handle.state().lastExit, it.handle.state().lastError], [0, { jobId: job.id, code: 0, at: iso(r.t0), tail: "" }, null]);
});

test("7. the child reports for itself, as its prompt said: the transport leaves the job alone", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r);
  it.spawn.onSpawn = async (start) => {
    const leased = startedJob(r, start);
    if (leased === undefined) return;
    r.write(leased);
    await r.queue.complete(leased.id, r.report(leased));
    start.child.exit(0);
  };
  await until(() => r.queue.get(job.id)?.status === "done", "the child to report for itself");
  await said(it, "nothing more to end");

  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.done"], "the report was made once, by the child");
  assert.deepEqual(r.attempts().map((row) => [row.worker, row.outcome]), [["cli", "done"]]);
  assert.deepEqual([it.handle.state().running.length, it.handle.state().lastExit?.code, it.handle.state().lastError], [0, 0, null]);
  assert.equal(it.spawn.starts[0]?.child.stops, 0, "the child was not stopped: it ended by itself");
});

test("8. the child exits with another code: the attempt is failed with the code and the last lines in the message; the attempt's outcome is failed", async (t) => {
  const r = rig(t);
  const job = r.task();
  const { handle, spawn } = start(r);
  spawn.onSpawn = ({ child }) => child.exit(7);
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");
  // A fake writes nothing. The lines a real program writes are in headless-process.test.ts.
  const reason = 'the worker program "Worker program" exited with code 7: it wrote nothing';
  assert.deepEqual([r.queue.get(job.id)?.error, r.queue.get(job.id)?.availableAt, r.queue.get(job.id)?.attempts], [`after 1 attempt: ${reason}`, iso(r.t0 + MINUTE), 1]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", reason]]);
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued"]);
  assert.equal(handle.state().lastError, reason);
});

test("three children that fail end the job for good: it is failed, and never taken again", async (t) => {
  const r = rig(t);
  const job = r.task();
  const counted = countingLooks(r);
  const { handle, spawn } = start(r, {}, { ctx: counted.ctx });
  spawn.onSpawn = ({ child }) => child.exit(1);
  const ended = async (attempt: number): Promise<void> => {
    await until(() => r.queue.get(job.id)?.attempts === attempt && r.queue.get(job.id)?.status !== "leased", `attempt ${attempt} to end`);
  };
  await ended(1);
  // The backoffs of §6.2.6: 1 min after the first failed attempt, 5 min after the second.
  r.clock.advance(MINUTE);
  await ended(2);
  assert.equal(r.queue.get(job.id)?.availableAt, iso(r.t0 + 6 * MINUTE));
  r.clock.advance(5 * MINUTE);
  await until(() => r.queue.get(job.id)?.status === "failed", "the third failed attempt to fail the job");

  assert.deepEqual([spawn.starts.length, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.doneAt], [3, 3, iso(r.t0 + 6 * MINUTE)]);
  assert.equal(r.queue.get(job.id)?.error, 'after 3 attempts: the worker program "Worker program" exited with code 1: it wrote nothing');
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.requeued", "job.leased", "job.requeued", "job.leased", "job.failed"], "three leases, two requeues, one end");
  // However long the clock moves, it is never taken again.
  const looks = counted.looks();
  r.clock.advance(60 * MINUTE);
  await until(() => counted.looks() >= looks + 3, "three looks to pass");
  assert.deepEqual([spawn.starts.length, handle.state().running.length], [3, 0]);
});

test("9. the child runs until 10 s before the lease ends: it is stopped by its handle, and the attempt is failed with the message about the lease", async (t) => {
  const r = rig(t);
  const job = r.task();
  const counted = countingLooks(r);
  const { handle, spawn } = start(r, {}, { ctx: counted.ctx, marginMs: 10_000 });
  await until(() => spawn.starts.length === 1, "the child to be started");
  const child = spawn.starts[0]?.child;

  // A second short of that moment the child is left alone, look after look.
  r.clock.advance(LEASE - 10_000 - 1000);
  const looks = counted.looks();
  await until(() => counted.looks() >= looks + 3, "three looks to pass");
  assert.deepEqual([child?.stops, r.queue.get(job.id)?.status], [0, "leased"]);

  // The moment: ten seconds before the lease ends.
  r.clock.advance(1000);
  await until(() => child?.stops === 1, "the child to be stopped by its handle");
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");
  const reason = 'the worker program "Worker program" ran past its lease and was stopped';
  assert.deepEqual([r.queue.get(job.id)?.error, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.availableAt], [`after 1 attempt: ${reason}`, 1, iso(r.t0 + LEASE - 10_000 + MINUTE)]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", reason]]);
  assert.deepEqual([handle.state().running.length, handle.state().lastError, spawn.starts.length], [0, reason, 1]);
});

test("12. stop(): every child is stopped by its handle, every attempt is failed with the server stopped during the job, and the promise resolves when none is left", async (t) => {
  const r = rig(t);
  const jobs = [r.task(), r.task(), r.task()];
  const { handle, spawn } = start(r, { concurrency: 2 });
  await until(() => spawn.starts.length === 2, "two children to be started");

  const stopping = stopped(handle);
  assert.deepEqual(jobs.slice(0, 2).map((job) => r.queue.get(job.id)?.status), ["leased", "leased"], "the stop is not over at once: the children end first");
  await stopping;

  assert.deepEqual(spawn.starts.map((one) => one.child.stops), [1, 1], "every child was stopped by its handle, once");
  for (const job of jobs.slice(0, 2)) {
    assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.error, r.queue.get(job.id)?.availableAt], ["queued", `after 1 attempt: ${STOPPED}`, iso(r.t0 + MINUTE)]);
  }
  assert.deepEqual(
    r.attempts().map((row) => [row.outcome, row.error]),
    jobs.slice(0, 2).map(() => ["failed", STOPPED]),
  );
  assert.deepEqual(r.kinds().slice(-2), ["job.requeued", "job.requeued"]);
  const state = handle.state();
  assert.deepEqual([state.running.length, state.lastExit?.code, state.lastError, jobs.slice(0, 2).some((job) => job.id === state.lastExit?.jobId)], [0, null, STOPPED, true], "none is left");

  // After the stop nothing is started: not for a job that waits, not by a change of the queue, not with the clock.
  const later = r.task();
  r.clock.advance(10 * MINUTE);
  // Long enough for looks to have come were the transport still looking: here one comes every few milliseconds.
  await sleep(60);
  assert.deepEqual([spawn.starts.length, r.queue.get(later.id)?.status, r.queue.get(jobs[2]?.id ?? "")?.status], [2, "queued", "queued"]);
  await stopped(handle);
});

test("16. state(): running while a child runs, lastExit after it, and lastError after a failure", async (t) => {
  const r = rig(t);
  const job = r.task();
  const { handle, spawn } = start(r);
  spawn.onSpawn = ({ child }) => child.exit(3);
  await until(() => spawn.starts.length === 1, "the child to be started");
  assert.deepEqual(handle.state(), { id: "cli", running: [{ jobId: job.id, attempt: 1, pid: PID, startedAt: iso(r.t0) }], lastExit: null, lastError: null });

  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");
  assert.deepEqual(handle.state(), {
    id: "cli",
    running: [],
    lastExit: { jobId: job.id, code: 3, at: iso(r.t0), tail: "" },
    lastError: 'the worker program "Worker program" exited with code 3: it wrote nothing',
  });
});
