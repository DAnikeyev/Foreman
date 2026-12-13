// The sums of the usage (§7.9): what a summary counts, how its breakdowns add up,
// and the window of a day. The attempts are the real queue's; the sums are checked against rows
// added up by hand, and never against the area's own arithmetic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import type { UsageSummary } from "../../src/usage/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { addUp, DAY, dayOf, ended, fold, HOUR, local, MINUTE, NO_REPORT, rig } from "./helpers/rig.ts";

/** The counts of a summary without its breakdowns. */
function counts(summary: UsageSummary) {
  const { byRole: _roles, byWorker: _workers, byDay: _days, byModel: _models, ...counted } = summary;
  return counted;
}

test("the sums: every attempt, its prompt's characters once, the time of the attempts that ended, and how many ended each way", async (t) => {
  const r = rig(t);
  const promptOf = (chars: number): string => "x".repeat(chars);
  const quick = r.task({ prompt: promptOf(10) });
  const twice = r.task({ prompt: promptOf(20) });
  const running = r.tick({ prompt: promptOf(30) });
  const stopped = r.task({ prompt: promptOf(40) });
  const lost = r.task({ prompt: promptOf(50) });

  r.take(quick, "ann");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(quick);

  r.take(twice, "bob");
  r.at(r.t0 + 5 * MINUTE);
  r.fails(twice, "no source");
  r.at(r.t0 + 6 * MINUTE);
  r.take(twice, "bob");
  r.at(r.t0 + 10 * MINUTE);
  await r.done(twice);

  r.at(r.t0 + 11 * MINUTE);
  r.take(stopped, "bob");
  r.at(r.t0 + 12 * MINUTE);
  r.queue.cancel(stopped.id);
  r.at(r.t0 + 13 * MINUTE);
  r.write(stopped);
  await assert.rejects(r.queue.complete(stopped.id, stopped.writes[0]), /was cancelled by the operator while it ran/);

  // Taken at 13 minutes: its lease of 30 minutes runs out at 43, and the first look after it ends it.
  r.take(lost, "ann");
  r.at(r.t0 + 44 * MINUTE);
  assert.equal(r.queue.expire(), 1, "one lease ran out: the tick that runs is not taken yet");
  // A tick a worker holds when the sums are asked for, taken now and well inside its lease.
  r.take(running, "ann");
  r.at(r.t0 + 50 * MINUTE);

  const since = iso(r.t0 - DAY);
  const summary = usageSummary(r.world.ctx, { since });
  const all = ended(2, 1, 1, 1);
  assert.deepEqual(summary, {
    attempts: 5,
    promptChars: 140,
    wallMs: 41 * MINUTE,
    byOutcome: all,
    // No worker reported a usage: nothing reported is counted, and no count says a worker gave a zero.
    reported: NO_REPORT,
    byRole: [{ key: "writer", attempts: 5, promptChars: 140, wallMs: 41 * MINUTE, byOutcome: all, reported: NO_REPORT }],
    byWorker: [
      { key: "bob", attempts: 3, promptChars: 80, wallMs: 9 * MINUTE, byOutcome: ended(1, 1, 0, 1), reported: NO_REPORT },
      { key: "ann", attempts: 2, promptChars: 60, wallMs: 32 * MINUTE, byOutcome: ended(1, 0, 1, 0), reported: NO_REPORT },
    ],
    byDay: [{ key: dayOf(r.t0), attempts: 5, promptChars: 140, wallMs: 41 * MINUTE, byOutcome: all, reported: NO_REPORT }],
    byModel: [],
  });

  // The sums are the sums of the rows of the same window, and each breakdown adds up to them.
  const rows = usageRows(r.world.ctx, { since });
  assert.equal(rows.length, 5);
  assert.deepEqual(counts(summary), fold(rows));
  for (const groups of [summary.byRole, summary.byWorker, summary.byDay]) assert.deepEqual(addUp(groups), fold(rows));

  // The same with no window given: seven days back from now keep every attempt that ended here.
  assert.deepEqual(usageSummary(r.world.ctx), summary);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 7 }), summary);

  // The tick that runs is in no sum while it runs: a window keeps what ended in it. It is counted when its end is.
  await r.done(running);
  const after = usageSummary(r.world.ctx, { since });
  assert.equal(after.attempts, 6);
  assert.equal(after.wallMs, 41 * MINUTE + 6 * MINUTE);
  assert.deepEqual(counts(after), fold(usageRows(r.world.ctx, { since })));
});

test("byRole, byWorker and byDay group the same attempts, and a day is the local day of the start", async (t) => {
  const r = rig(t);
  const morning = local(2026, 0, 15, 9);
  // A quarter to midnight: the tick ends 29 minutes later, inside its lease of 30 and after local midnight.
  const evening = local(2026, 0, 15, 23, 45);
  const night = local(2026, 0, 16, 2);
  const promptOf = (chars: number): string => "x".repeat(chars);
  // Queued before any of them is taken: from here the clock only moves forward.
  r.at(morning);
  const written = r.task({ prompt: promptOf(100) });
  const judged = r.task({ role: "editor", prompt: promptOf(200), writes: [{ path: "company/reports/editor/one.md", shape: "A verdict" }] });
  const drafted = r.tick({ prompt: promptOf(400) });
  const revised = r.task({ prompt: promptOf(800) });

  r.take(written, "ann");
  r.at(morning + 10 * MINUTE);
  await r.done(written);
  r.at(morning + 20 * MINUTE);
  r.take(judged, "bob");
  r.at(morning + 40 * MINUTE);
  r.fails(judged, "the draft has no source");
  // Begun before local midnight, and ended after it.
  r.at(evening);
  r.take(drafted, "bob");
  r.at(evening + 29 * MINUTE);
  await r.done(drafted);
  r.at(night);
  r.take(revised, "bob");
  r.at(night + 5 * MINUTE);
  await r.done(revised);

  const summary = usageSummary(r.world.ctx, { days: 2 });
  assert.equal(summary.attempts, 4);
  assert.equal(summary.promptChars, 1500);
  assert.equal(summary.wallMs, 64 * MINUTE);
  assert.deepEqual(
    summary.byRole.map((group) => [group.key, group.attempts, group.promptChars, group.wallMs, group.byOutcome.failed]),
    [
      ["writer", 3, 1300, 44 * MINUTE, 0],
      ["editor", 1, 200, 20 * MINUTE, 1],
    ],
  );
  assert.deepEqual(
    summary.byWorker.map((group) => [group.key, group.attempts, group.promptChars, group.wallMs]),
    [
      ["bob", 3, 1400, 54 * MINUTE],
      ["ann", 1, 100, 10 * MINUTE],
    ],
  );
  // The day is the local day of `startedAt`: the tick that began at 23:45 is of the day it began.
  assert.deepEqual(
    summary.byDay.map((group) => [group.key, group.attempts, group.promptChars, group.wallMs]),
    [
      ["2026-01-15", 3, 700, 59 * MINUTE],
      ["2026-01-16", 1, 800, 5 * MINUTE],
    ],
  );
  const rows = usageRows(r.world.ctx, { since: iso(r.world.clock.now() - 2 * DAY) });
  assert.equal(rows.length, 4);
  for (const groups of [summary.byRole, summary.byWorker, summary.byDay]) assert.deepEqual(addUp(groups), fold(rows));
});

test("days: 1 sums one day back from now: what ended within it, and not what ended before", async (t) => {
  const r = rig(t);
  const now = r.t0 + 3 * DAY;
  const endedAt = { longAgo: now - 3 * DAY + 5 * MINUTE, before: now - 25 * HOUR, edge: now - 24 * HOUR, inside: now - 23 * HOUR, late: now - MINUTE };
  // Each job is taken five minutes before it ends.
  const takenAt = { longAgo: now - 3 * DAY, before: endedAt.before - 5 * MINUTE, edge: endedAt.edge - 5 * MINUTE, inside: endedAt.inside - 5 * MINUTE, late: endedAt.late - 5 * MINUTE };
  r.at(takenAt.longAgo);
  const jobs = { longAgo: r.task(), before: r.task(), edge: r.task(), inside: r.task(), late: r.task(), running: r.task() };
  for (const key of ["longAgo", "before", "edge", "inside", "late"] as const) {
    r.at(takenAt[key]);
    r.take(jobs[key]);
    r.at(endedAt[key]);
    await r.done(jobs[key]);
  }
  r.at(now - MINUTE);
  r.take(jobs.running);

  r.at(now);
  const one = usageSummary(r.world.ctx, { days: 1 });
  const rows = usageRows(r.world.ctx, { since: iso(now - DAY) });
  // The moment the window starts is in it: the attempt that ended exactly a day ago is summed.
  assert.deepEqual(
    rows.map((row) => row.jobId),
    [jobs.late.id, jobs.inside.id, jobs.edge.id],
  );
  assert.deepEqual(counts(one), fold(rows));
  assert.equal(one.attempts, 3);
  // Three days back is in seven days. The attempt that runs is in no window.
  const seven = usageSummary(r.world.ctx);
  assert.equal(seven.attempts, 5);
  assert.deepEqual(counts(seven), fold(usageRows(r.world.ctx, { since: iso(now - 7 * DAY) })));
});

test("hours: 2 sums two hours back from now and no day beside them: what ended within them; with days too the window is both; and a `since` narrows it", async (t) => {
  const r = rig(t);
  const now = r.t0 + 3 * DAY;
  const endedAt = { before: now - 2 * HOUR - MINUTE, edge: now - 2 * HOUR, inside: now - HOUR, late: now - MINUTE };
  // Each job is taken five minutes before it ends.
  const takenAt = { before: endedAt.before - 5 * MINUTE, edge: endedAt.edge - 5 * MINUTE, inside: endedAt.inside - 5 * MINUTE, late: endedAt.late - 5 * MINUTE };
  r.at(takenAt.before);
  const jobs = { before: r.task(), edge: r.task(), inside: r.task(), late: r.task() };
  for (const key of ["before", "edge", "inside", "late"] as const) {
    r.at(takenAt[key]);
    r.take(jobs[key]);
    r.at(endedAt[key]);
    await r.done(jobs[key]);
  }

  r.at(now);
  const two = usageSummary(r.world.ctx, { hours: 2 });
  const rows = usageRows(r.world.ctx, { since: iso(now - 2 * HOUR) });
  // The moment the window starts is in it: the attempt that ended exactly two hours ago is summed.
  assert.deepEqual(
    rows.map((row) => row.jobId),
    [jobs.late.id, jobs.inside.id, jobs.edge.id],
  );
  assert.deepEqual(counts(two), fold(rows));
  assert.equal(two.attempts, 3, "with hours given, the seven days are none: all four ended within a day, and two hours hold three");
  // An hour and a day: the window is twenty-five hours.
  const both = usageSummary(r.world.ctx, { days: 1, hours: 1 });
  assert.deepEqual(counts(both), fold(usageRows(r.world.ctx, { since: iso(now - DAY - HOUR) })));
  assert.equal(both.attempts, 4);
  // A `since` narrows a window and never widens it.
  assert.deepEqual(counts(usageSummary(r.world.ctx, { hours: 2, since: iso(now - 30 * MINUTE) })), fold(usageRows(r.world.ctx, { since: iso(now - 30 * MINUTE) })));
  // What is not a whole number of hours, or more than a year of them, is refused with the range to give.
  assert.throws(() => usageSummary(r.world.ctx, { hours: 1.5 }), /^Refusal: hours must be a whole number from 0 to 8784 \(got 1\.5\): give how many hours back the usage is summed$/);
  assert.throws(() => usageSummary(r.world.ctx, { hours: 8785 }), /^Refusal: hours must be a whole number from 0 to 8784 \(got 8785\)/);
  assert.throws(() => usageSummary(r.world.ctx, { hours: -1 }), /^Refusal: hours must be a whole number from 0 to 8784 \(got -1\)/);
});

test("`at`: the window is measured from a moment given and not from the clock, which is not read", async (t) => {
  const r = rig(t);
  const now = r.t0 + 3 * DAY;
  // Each job is taken five minutes before it ends: three hours before `now`, two, and one.
  const jobs = [r.task(), r.task(), r.task()];
  for (const [at, job] of jobs.entries()) {
    const endedAt = now - (at + 1) * HOUR;
    r.at(endedAt - 5 * MINUTE);
    r.take(job);
    r.at(endedAt);
    await r.done(job);
  }
  // The clock stands an hour past `now` and is not looked at: the window is the two hours before `now`, which hold two of the three.
  r.at(now + HOUR);
  const standing = { ...r.world.ctx, clock: (): number => assert.fail("the clock is not read while a moment is given") };
  const two = usageSummary(standing, { hours: 2, at: iso(now) });
  assert.deepEqual(counts(two), fold(usageRows(r.world.ctx, { since: iso(now - 2 * HOUR) })));
  assert.equal(two.attempts, 2);
  // Without `at` the window is the two hours before the clock: the attempt that ended an hour before `now` alone is in it.
  assert.equal(usageSummary(r.world.ctx, { hours: 2 }).attempts, 1);
});

test("a job without a role, as a ledger written by hand may hold, is under its worker and in no group by role", (t) => {
  const r = rig(t);
  r.seed({ id: "j-bare", role: null, promptChars: 12 }, [{ worker: "ann", startedAt: r.t0, endedAt: r.t0 + MINUTE }]);
  r.seed({ id: "j-said", role: "writer", promptChars: 12 }, [{ worker: "ann", startedAt: r.t0 + MINUTE, endedAt: r.t0 + 3 * MINUTE }]);
  const summary = usageSummary(r.world.ctx, { days: 1 });
  assert.deepEqual(counts(summary), { attempts: 2, promptChars: 24, wallMs: 3 * MINUTE, byOutcome: ended(2, 0, 0, 0), reported: NO_REPORT });
  assert.deepEqual(summary.byRole.map((group) => [group.key, group.attempts]), [["writer", 1]]);
  assert.deepEqual(summary.byWorker.map((group) => [group.key, group.attempts]), [["ann", 2]]);
});

test("a job whose prompt was never counted, as a ledger written by hand may hold, costs no characters, and its attempt is counted", (t) => {
  const r = rig(t);
  r.seed({ id: "j-uncounted", promptChars: null }, [{ worker: "ann", startedAt: r.t0, endedAt: r.t0 + MINUTE }]);
  const summary = usageSummary(r.world.ctx, { days: 1 });
  assert.deepEqual(counts(summary), { attempts: 1, promptChars: 0, wallMs: MINUTE, byOutcome: ended(1, 0, 0, 0), reported: NO_REPORT });
});
