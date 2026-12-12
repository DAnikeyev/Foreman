// The rows of the usage (§7.9): one an attempt, with what its job was, newest first,
// and what a filter keeps. Every attempt here is made by the real queue, so a row is what the queue
// really wrote: a test says what the queue did, and the usage says it back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { DAY, MINUTE, NOTHING, rig } from "./helpers/rig.ts";

test("an empty ledger: no rows, and a summary of zeros", (t) => {
  const r = rig(t);
  assert.deepEqual(usageRows(r.world.ctx), []);
  assert.deepEqual(usageSummary(r.world.ctx), NOTHING);
});

test("an attempt that ended well: one row with the job's kind, role, worker and prompt characters, and the time it took", async (t) => {
  const r = rig(t);
  // An emoji is two UTF-16 code units, and the job counts what `String.length` counts.
  const plain = "# Task: write the report x\n";
  const prompt = plain.replace("x", "\u{1F600}");
  assert.equal(prompt.length, plain.length + 1);
  const job = r.task({ prompt });
  r.take(job, "ann");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(job);
  assert.deepEqual(usageRows(r.world.ctx), [
    {
      jobId: job.id,
      kind: "task",
      role: "writer",
      worker: "ann",
      attempt: 1,
      promptChars: prompt.length,
      startedAt: iso(r.t0),
      endedAt: iso(r.t0 + 2 * MINUTE),
      wallMs: 2 * MINUTE,
      outcome: "done",
      error: null,
      reported: null,
    },
  ]);
});

test("three attempts of one job: three rows, one an attempt, each with how and when it ended", async (t) => {
  const r = rig(t);
  const job = r.task();
  // 1. The worker reports, three minutes in, that the work cannot be done.
  r.take(job, "ann");
  r.at(r.t0 + 3 * MINUTE);
  r.fails(job, "the source did not answer");
  // 2. Nobody reports, and the lease of 30 minutes runs out.
  r.at(r.t0 + 4 * MINUTE);
  r.take(job, "bob");
  r.at(r.t0 + 35 * MINUTE);
  assert.equal(r.queue.expire(), 1);
  // 3. The last attempt fails too, and the job has no attempt left.
  r.at(r.t0 + 40 * MINUTE);
  r.take(job, "bob");
  r.at(r.t0 + 41 * MINUTE);
  r.fails(job, "still nothing");
  assert.equal(r.queue.get(job.id)?.status, "failed");

  const rows = usageRows(r.world.ctx, { jobId: job.id });
  assert.equal(rows.length, 3, "one row an attempt");
  // Newest first, as the function says.
  assert.deepEqual(
    rows.map((row) => row.attempt),
    [3, 2, 1],
  );
  // In the order of the attempts.
  const inOrder = [...rows].sort((a, b) => a.attempt - b.attempt);
  assert.deepEqual(
    inOrder.map((row) => [row.attempt, row.worker, row.startedAt, row.endedAt, row.wallMs, row.outcome, row.error]),
    [
      [1, "ann", iso(r.t0), iso(r.t0 + 3 * MINUTE), 3 * MINUTE, "failed", "the source did not answer"],
      [2, "bob", iso(r.t0 + 4 * MINUTE), iso(r.t0 + 34 * MINUTE), 30 * MINUTE, "lease-expired", "the lease ran out"],
      [3, "bob", iso(r.t0 + 40 * MINUTE), iso(r.t0 + 41 * MINUTE), MINUTE, "failed", "still nothing"],
    ],
  );
});

test("an attempt that runs: no end and no time yet, and the outcome running", (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job, "ann");
  // Five minutes later it still runs: nothing is worked out from the clock of the look.
  r.at(r.t0 + 5 * MINUTE);
  assert.deepEqual(usageRows(r.world.ctx), [
    {
      jobId: job.id,
      kind: "task",
      role: "writer",
      worker: "ann",
      attempt: 1,
      promptChars: job.promptChars,
      startedAt: iso(r.t0),
      endedAt: null,
      wallMs: null,
      outcome: "running",
      error: null,
      reported: null,
    },
  ]);
});

test("a to-do has no rows: it is never leased, however it ends", async (t) => {
  const r = rig(t);
  const open = r.todo();
  const finished = r.todo({ title: "A second" });
  r.queue.finishTodo(finished.id);
  const cancelled = r.todo({ title: "A third" });
  r.queue.cancel(cancelled.id);
  // A job that was leased is there to tell the to-dos from.
  const task = r.task();
  r.take(task);
  await r.done(task);
  assert.deepEqual(
    usageRows(r.world.ctx).map((row) => row.jobId),
    [task.id],
  );
  assert.deepEqual(usageRows(r.world.ctx, { jobId: open.id }), []);
  assert.deepEqual(usageRows(r.world.ctx, { jobId: finished.id }), []);
  assert.deepEqual(usageRows(r.world.ctx, { kind: "todo" }), []);
});

test("since keeps the attempts that ended at or after the moment, and only those", async (t) => {
  const r = rig(t);
  const first = r.task();
  r.take(first);
  r.at(r.t0 + MINUTE);
  await r.done(first);
  const second = r.task();
  r.take(second);
  r.at(r.t0 + 3 * MINUTE);
  await r.done(second);
  const running = r.task();
  r.take(running);
  r.at(r.t0 + 5 * MINUTE);

  const ids = (since: string) => usageRows(r.world.ctx, { since }).map((row) => row.jobId);
  // Without a moment, every attempt is there, the one that runs included.
  assert.deepEqual(usageRows(r.world.ctx).map((row) => row.jobId), [running.id, second.id, first.id]);
  // At the moment is kept: the second ended exactly then.
  assert.deepEqual(ids(iso(r.t0 + 3 * MINUTE)), [second.id]);
  assert.deepEqual(ids(iso(r.t0 + 3 * MINUTE + 1)), []);
  assert.deepEqual(ids(iso(r.t0)), [second.id, first.id]);
  // The one that runs has not ended, so it is in no window: it is counted when its end is.
  assert.deepEqual(ids(iso(r.t0 - DAY)), [second.id, first.id]);
});

test("role, worker, kind and jobId keep their own, and together", async (t) => {
  const r = rig(t);
  const edits = r.task({ role: "editor", writes: [{ path: "company/reports/editor/one.md", shape: "A report" }] });
  r.take(edits, "bob");
  r.at(r.t0 + MINUTE);
  await r.done(edits);
  const writes = r.task();
  r.take(writes, "ann");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(writes);
  const tick = r.tick();
  r.take(tick, "ann");
  r.at(r.t0 + 3 * MINUTE);
  await r.done(tick);
  const broken = r.task();
  r.take(broken, "bob");
  r.at(r.t0 + 4 * MINUTE);
  r.fails(broken);

  const ids = (filter: Parameters<typeof usageRows>[1]) => usageRows(r.world.ctx, filter).map((row) => row.jobId);
  assert.deepEqual(ids(undefined), [broken.id, tick.id, writes.id, edits.id]);
  assert.deepEqual(ids({ role: "editor" }), [edits.id]);
  assert.deepEqual(ids({ role: "writer" }), [broken.id, tick.id, writes.id]);
  assert.deepEqual(ids({ worker: "ann" }), [tick.id, writes.id]);
  assert.deepEqual(ids({ worker: "bob" }), [broken.id, edits.id]);
  assert.deepEqual(ids({ kind: "tick" }), [tick.id]);
  assert.deepEqual(ids({ kind: "task" }), [broken.id, writes.id, edits.id]);
  assert.deepEqual(ids({ jobId: writes.id }), [writes.id]);
  // Together they keep what they have in common.
  assert.deepEqual(ids({ role: "writer", worker: "bob" }), [broken.id]);
  assert.deepEqual(ids({ role: "writer", kind: "task" }), [broken.id, writes.id]);
  assert.deepEqual(ids({ jobId: writes.id, role: "editor" }), []);
  // What nothing matches keeps nothing, and is no error: a filter narrows, and is no lookup.
  assert.deepEqual(ids({ role: "nobody" }), []);
  assert.deepEqual(ids({ worker: "" }), []);
  assert.deepEqual(ids({ jobId: "j-none" }), []);
  assert.deepEqual(ids({ kind: "todo" }), []);
});

test("newest is by when an attempt started, not by when it ended", async (t) => {
  const r = rig(t);
  const slow = r.task();
  r.take(slow, "ann");
  r.at(r.t0 + MINUTE);
  const quick = r.task();
  r.take(quick, "bob");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(quick);
  r.at(r.t0 + 10 * MINUTE);
  await r.done(slow);
  // The quick one started later and ended earlier.
  assert.deepEqual(
    usageRows(r.world.ctx).map((row) => [row.jobId, row.startedAt, row.endedAt]),
    [
      [quick.id, iso(r.t0 + MINUTE), iso(r.t0 + 2 * MINUTE)],
      [slow.id, iso(r.t0), iso(r.t0 + 10 * MINUTE)],
    ],
  );
});

test("a list is 500 rows unless a limit is given; the newest are kept", (t) => {
  const r = rig(t);
  r.seed({ id: "j-many", promptChars: 7 }, Array.from({ length: 600 }, (_, index) => ({ worker: "ann", startedAt: r.t0 + index, endedAt: r.t0 + index })));
  const attempt = (filter: Parameters<typeof usageRows>[1]) => usageRows(r.world.ctx, filter).map((row) => row.attempt);
  const listed = attempt(undefined);
  assert.equal(listed.length, 500);
  assert.deepEqual(listed.slice(0, 3), [600, 599, 598]);
  assert.deepEqual(listed.slice(-2), [102, 101]);
  assert.equal(attempt({ limit: 1000 }).length, 600);
  assert.deepEqual(attempt({ limit: 2 }), [600, 599]);
  assert.deepEqual(attempt({ limit: 0 }), []);
  // A limit is whole and not negative: SQLite would read a negative one as no limit at all.
  assert.equal(attempt({ limit: 7.9 }).length, 7);
  assert.deepEqual(attempt({ limit: -5 }), []);
  assert.equal(attempt({ limit: Number.NaN }).length, 500);
  // Too large to be a whole number exactly: it is no limit, and not a refusal that names nothing.
  assert.equal(attempt({ limit: 1e20 }).length, 600);
  // The filter keeps its rows first, and the limit cuts what is left.
  r.seed({ id: "j-two", promptChars: 7 }, [1, 2].map((n) => ({ worker: "bob", startedAt: r.t0 + 1000 + n, endedAt: r.t0 + 1000 + n })));
  assert.deepEqual(attempt({ worker: "bob", limit: 1 }), [2]);
});

test("a since of another shape is refused: compared as text, it would order wrongly and drop attempts without a word", (t) => {
  const r = rig(t);
  const job = r.task();
  r.take(job);
  r.at(r.t0 + MINUTE);
  r.fails(job);
  const shape = "since must be a moment as the ledger keeps it, YYYY-MM-DDTHH:MM:SS.sssZ (got ";
  for (const since of ["yesterday", "2026-01-15T09:00:00Z", "2026-01-15", "", "2026-13-45T99:99:99.999Z"]) {
    refusal(() => usageRows(r.world.ctx, { since }), 400, shape + JSON.stringify(since) + ")");
    refusal(() => usageSummary(r.world.ctx, { since }), 400, shape + JSON.stringify(since) + ")");
  }
  // The last of them has the shape of a moment and is no date: the shape alone does not make one.
  // A number is no moment either, whichever it counts.
  refusal(() => usageRows(r.world.ctx, { since: r.t0 as unknown as string }), 400, `${shape}${r.t0})`);
  refusal(() => usageSummary(r.world.ctx, { since: r.t0 as unknown as string }), 400, `${shape}${r.t0})`);
  // Null is a field left out: it keeps everything.
  assert.equal(usageRows(r.world.ctx, { since: null as unknown as string }).length, 1);
});
