// What a headless transport does when nothing goes as planned: a lease that ended before it looked, a
// program that cannot start, a look that fails, a stop that comes at once or twice, a child that
// outlives its job, a prompt file that cannot be written. The report a child leaves is in
// report.test.ts. The child is a fake here, and no program runs.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { dirname } from "node:path";
import { ForemanError, iso } from "../../src/core/index.ts";
import type { Queue } from "../../src/jobs/index.ts";
import { DEFAULT_LEASE_MARGIN_MS, DEFAULT_TRANSPORT_LOOK_MS } from "../../src/transports/index.ts";
import { until } from "../core/helpers/world.ts";
import { countingLooks, jobStarted, LEASE, MINUTE, promptFile, rig, start, startedJob, stopped, writesAndEnds } from "./helpers/rig.ts";

test("the defaults: a look every second, and a child stopped ten seconds before the lease ends", () => {
  assert.deepEqual([DEFAULT_TRANSPORT_LOOK_MS, DEFAULT_LEASE_MARGIN_MS], [1000, 10_000]);
});

test("a lease that ran out and was ended by a sweep before the transport looked: the child is stopped, and the attempt is not spent twice", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r);
  await until(() => it.spawn.starts.length === 1, "the child to be started");
  const child = it.spawn.starts[0]?.child;

  // The transport did not stop the child in time, as after a sleep of the machine: the lease ran out, and the sweep of the server ended the attempt (§6.2.7).
  r.clock.advance(LEASE + MINUTE);
  r.queue.expire();
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.error, r.queue.get(job.id)?.attempts], ["queued", "after 1 attempt: the lease ran out", 1]);

  await until(() => child?.stops === 1, "the child to be stopped: no child outlives the lease of its job");
  await until(() => it.lines.some((line) => line.includes("nothing more to end")), "the transport to leave the ended attempt alone");
  assert.equal(r.queue.get(job.id)?.error, "after 1 attempt: the lease ran out", "not failed a second time, and not with another reason");
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["lease-expired", "the lease ran out"]]);
  assert.deepEqual([it.handle.state().lastError, r.kinds()], [null, ["job.created", "job.leased", "job.requeued"]]);
});

test("a program that cannot be started: the attempt is failed with what the system said, which names the program, and the transport goes on", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r, { command: ["no-such-program", "{promptFile}"] });
  it.spawn.onSpawn = ({ child }) => child.never(new Error("spawn no-such-program ENOENT"));
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");

  const reason = 'the worker program "Worker program" could not be started: spawn no-such-program ENOENT';
  assert.deepEqual([r.queue.get(job.id)?.error, it.handle.state().lastError], [`after 1 attempt: ${reason}`, reason]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", reason]]);
  assert.deepEqual([it.handle.state().running, it.handle.state().lastExit], [[], null], "no child ever ran, and none exited");
  // The backoff over, the program is tried again: the transport itself is well.
  r.clock.advance(MINUTE);
  await until(() => it.spawn.starts.length === 2, "a second start");
  assert.equal(r.queue.get(job.id)?.attempts, 2);
});

test("a spawner that throws when it is called: the attempt is failed with what it said, and the transport goes on", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r, {}, {
    spawn: () => {
      throw new TypeError("the spawner is broken");
    },
  });
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");
  assert.equal(r.queue.get(job.id)?.error, 'after 1 attempt: the worker program "Worker program" could not be started: the spawner is broken');
  assert.deepEqual([it.handle.state().running, it.handle.state().lastExit?.jobId ?? null, it.spawn.starts.length], [[], null, 0]);
});

test("a look that fails is said once, its fault is the last error, and the transport goes on looking", async (t) => {
  const r = rig(t);
  const job = r.task();
  let free = false;
  const held = "the ledger file is held by another process";
  const flaky: Queue = {
    ...r.queue,
    leaseNext: (options) => {
      if (!free) throw new ForemanError("ledger.locked", held);
      return r.queue.leaseNext(options);
    },
  };
  const counted = countingLooks(r);
  const it = start(r, {}, { queue: flaky, ctx: counted.ctx });
  const complaints = (): number => it.lines.filter((line) => line.includes("a look failed")).length;
  const looks = counted.looks();
  await until(() => complaints() === 1 && counted.looks() >= looks + 4, "the fault to be said, and four looks to have been made");
  assert.deepEqual([it.spawn.starts.length, complaints(), it.handle.state().lastError, it.handle.state().running.length], [0, 1, held, 0], "the same fault is said once, and not at every look; no child was started");

  // The ledger is free again: the next look takes the job, and nothing more is said.
  free = true;
  await until(() => it.spawn.starts.length === 1, "the job to be taken once a look can be made");
  assert.deepEqual([jobStarted(it.spawn.starts[0]?.args ?? []), complaints(), it.handle.state().lastError], [job.id, 1, held]);
});

test("a child that reported for itself and did not exit is stopped no later than the moment of its lease, and nothing more is done to the job", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r, {}, { marginMs: 10_000 });
  it.spawn.onSpawn = async (start) => {
    const leased = startedJob(r, start);
    if (leased === undefined) return;
    r.write(leased);
    await r.queue.complete(leased.id, r.report(leased));
    // And it stays, as a program that forgot to end does.
  };
  await until(() => r.queue.get(job.id)?.status === "done", "the child to report for itself");
  assert.deepEqual([it.handle.state().running.length, it.spawn.starts[0]?.child.stops], [1, 0], "the job is done, and its child still takes a place");

  // The lease of the job bounds its child (§6.12, step 4): ten seconds before the lease ends it is stopped.
  r.clock.advance(LEASE - 10_000);
  await until(() => it.spawn.starts[0]?.child.stops === 1, "the child to be stopped at the moment of the lease");
  await until(() => it.lines.some((line) => line.includes("nothing more to end")), "nothing more to be done");
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.done"]);
  assert.deepEqual([it.handle.state().lastError, it.handle.state().lastExit?.code, it.handle.state().running.length], [null, null, 0]);
});

test("a job the operator cancelled, whose child ends well by itself first: it ends cancelled, whatever the child wrote", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r);
  it.spawn.onSpawn = (start) => {
    const leased = startedJob(r, start);
    if (leased !== undefined) r.write(leased);
  };
  await until(() => it.spawn.starts.length === 1, "the child to be started");

  // The child ends with 0 at the moment the cancellation is asked for: a report is refused after it (§6.2.8).
  r.queue.cancel(job.id);
  it.spawn.starts[0]?.child.exit(0);
  await until(() => r.queue.get(job.id)?.status === "cancelled", "the job to end cancelled");
  assert.deepEqual([r.queue.get(job.id)?.attempts, r.attempts().map((row) => row.outcome)], [1, ["cancelled"]]);
  assert.equal(r.kinds().filter((kind) => kind === "job.done").length, 0, "the report of a cancelled job is not accepted");
});

test("a child that is stopped from outside, by neither the transport nor itself: the attempt is failed with it, and no code is said to be its exit", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r);
  it.spawn.onSpawn = ({ child }) => child.exit(null);
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed");
  const reason = 'the worker program "Worker program" was stopped from outside: it wrote nothing';
  assert.deepEqual([r.queue.get(job.id)?.error, it.handle.state().lastExit, it.handle.state().lastError], [`after 1 attempt: ${reason}`, { jobId: job.id, code: null, at: iso(r.t0), tail: "" }, reason]);
});

test("a prompt file that cannot be written fails that attempt alone, with what was wrong: the transport goes on", async (t) => {
  const r = rig(t);
  // A file where the folder of the prompt files should be.
  mkdirSync(dirname(r.world.paths.prompts), { recursive: true });
  writeFileSync(r.world.paths.prompts, "not a folder");
  const first = r.task();
  const counted = countingLooks(r);
  const it = start(r, {}, { ctx: counted.ctx });
  await until(() => r.queue.get(first.id)?.status === "queued", "the attempt to be failed");
  assert.match(r.queue.get(first.id)?.error ?? "", /^after 1 attempt: the prompt file "company\/state\/prompts\/j-1-1\.txt" could not be written: EEXIST/);
  assert.deepEqual([it.spawn.starts.length, r.attempts().map((row) => row.outcome)], [0, ["failed"]]);

  // The next job is treated the same way, by a transport that is still looking.
  const second = r.task();
  const looks = counted.looks();
  await until(() => r.queue.get(second.id)?.status === "queued" && counted.looks() >= looks + 2, "the second job to meet the same fault");
  assert.match(r.queue.get(second.id)?.error ?? "", /^after 1 attempt: the prompt file "company\/state\/prompts\/j-2-1\.txt" could not be written: EEXIST/);
});

test("two stops at once: both resolve, and every child is stopped once", async (t) => {
  const r = rig(t);
  r.task();
  const it = start(r);
  await until(() => it.spawn.starts.length === 1, "the child to be started");
  await Promise.all([stopped(it.handle), stopped(it.handle)]);
  assert.equal(it.spawn.starts[0]?.child.stops, 1);
  assert.equal(it.handle.state().running.length, 0);
  assert.equal(r.kinds().at(-1), "job.requeued");
});

test("two transports on one queue lease under their own ids, and no job reaches both", async (t) => {
  const r = rig(t);
  const jobs = [r.task(), r.task(), r.task()];
  const day = start(r, { id: "day", title: "Day program" });
  const night = start(r, { id: "night", title: "Night program" });
  await until(() => day.spawn.starts.length + night.spawn.starts.length === 2, "a child from each transport");
  const [ofDay, ofNight] = [jobStarted(day.spawn.starts[0]?.args ?? []), jobStarted(night.spawn.starts[0]?.args ?? [])];
  assert.notEqual(ofDay, ofNight);
  assert.deepEqual([r.queue.get(ofDay)?.leasedBy, r.queue.get(ofNight)?.leasedBy, r.queue.get(jobs[2]?.id ?? "")?.status], ["day", "night", "queued"]);

  // What one transport fails is said to be its own: the states are two.
  day.spawn.starts[0]?.child.exit(1);
  await until(() => r.queue.get(ofDay)?.status === "queued", "the day's attempt to be failed");
  const failed = day.handle.state();
  assert.deepEqual([failed.id, failed.lastExit, failed.lastError], ["day", { jobId: ofDay, code: 1, at: iso(r.t0), tail: "" }, 'the worker program "Day program" exited with code 1: it wrote nothing']);
  assert.deepEqual(night.handle.state(), { id: "night", running: [{ jobId: ofNight, attempt: 1, pid: 4_000_004, startedAt: iso(r.t0) }], lastExit: null, lastError: null }, "the night transport knows nothing of the day's fault");
  // And the place it freed is taken by the transport that freed it.
  await until(() => day.spawn.starts.length === 2, "the day transport to take the next job");
  assert.deepEqual([jobStarted(day.spawn.starts[1]?.args ?? []), r.queue.get(jobs[2]?.id ?? "")?.leasedBy, night.spawn.starts.length], [jobs[2]?.id, "day", 1]);
});

test("a sleep that ends at once starves nothing: the exits of children and a stop are still seen", { timeout: 10_000 }, async (t) => {
  const r = rig(t);
  const jobs = [r.task(), r.task()];
  const it = start(r, {}, { sleep: () => Promise.resolve() });
  writesAndEnds(r, it.spawn);
  await until(() => jobs.every((job) => r.queue.get(job.id)?.status === "done"), "both jobs to be done, one after the other");
  assert.equal(promptFile(r, jobs[0] as (typeof jobs)[number]).length > 0, true);
  await stopped(it.handle);
  assert.equal(it.handle.state().running.length, 0);
});

test("a log that cannot be written changes nothing: an attempt is ended once, and ended well", async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = start(r, {}, {
    log: () => {
      throw new Error("stderr is closed");
    },
  });
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(job.id)?.status === "done", "the job to be done");
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["done", null]]);
  await stopped(it.handle);
});
