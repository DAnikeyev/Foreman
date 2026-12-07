// The breakdowns of a summary (§7.9): at most fifty groups each, the most used first. The rows are
// written by hand here, in the shape the queue writes them: a test needs more workers, roles and
// days than a queue makes in the time of a test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { usageSummary } from "../../src/usage/index.ts";
import { HOUR, local, MINUTE, rig } from "./helpers/rig.ts";

/** A number in two figures, as a name of a test writes it. */
const two = (n: number): string => String(n).padStart(2, "0");

test("byWorker holds fifty workers at the most, the most used first, and the least used are left out", (t) => {
  const r = rig(t);
  // The worker nn made 61 − nn attempts, an hour ago.
  const attempts = Array.from({ length: 60 }, (_, index) => index + 1).flatMap((n) =>
    Array.from({ length: 61 - n }, (_, k) => ({ worker: `w-${two(n)}`, startedAt: r.t0 - HOUR + n * MINUTE + k, endedAt: r.t0 - HOUR + n * MINUTE + k })),
  );
  r.seed({ id: "j-1", promptChars: 5 }, attempts);
  const summary = usageSummary(r.world.ctx, { days: 7 });
  assert.equal(summary.attempts, 1830);
  assert.deepEqual(
    summary.byWorker.map((group) => group.key),
    Array.from({ length: 50 }, (_, index) => `w-${two(index + 1)}`),
  );
  assert.deepEqual(
    summary.byWorker.map((group) => group.attempts),
    Array.from({ length: 50 }, (_, index) => 60 - index),
  );
  // The prompt is counted once an attempt.
  assert.equal(summary.byWorker[0].promptChars, 60 * 5);
});

test("byRole holds fifty roles at the most", (t) => {
  const r = rig(t);
  for (let n = 1; n <= 55; n += 1) {
    r.seed({ id: `j-${n}`, role: `role-${two(n)}`, promptChars: 1 }, [{ worker: "ann", startedAt: r.t0 - n, endedAt: r.t0 - n }]);
  }
  const summary = usageSummary(r.world.ctx, { days: 7 });
  assert.equal(summary.attempts, 55);
  assert.deepEqual(
    summary.byRole.map((group) => group.key),
    Array.from({ length: 50 }, (_, index) => `role-${two(index + 1)}`),
  );
});

test("byDay holds fifty days at the most: of days equally used, the earliest keep their place", (t) => {
  const r = rig(t);
  // The first of February, six in the evening; and noon of each of the 55 days before it.
  r.at(local(2026, 1, 1, 18));
  for (let back = 0; back < 55; back += 1) {
    const noon = local(2026, 0, 31 - back, 12);
    r.seed({ id: `j-day-${back}`, promptChars: 1 }, [{ worker: "ann", startedAt: noon, endedAt: noon + MINUTE }]);
  }
  const summary = usageSummary(r.world.ctx, { days: 60 });
  assert.equal(summary.attempts, 55);
  assert.equal(summary.byDay.length, 50);
  assert.deepEqual(
    summary.byDay.slice(0, 3).map((group) => group.key),
    ["2025-12-08", "2025-12-09", "2025-12-10"],
  );
  assert.equal(summary.byDay[49].key, "2026-01-26");
  for (const day of ["2026-01-27", "2026-01-28", "2026-01-29", "2026-01-30", "2026-01-31"]) {
    assert.equal(summary.byDay.some((group) => group.key === day), false, `${day} is one of the fifty`);
  }
});

test("the most used first: by attempts, then by the characters they cost to read, then by their time; of one usage, by name", (t) => {
  const r = rig(t);
  const used = (worker: string, count: number, chars: number, ms: number) =>
    r.seed(
      { id: `j-${worker}`, promptChars: chars },
      Array.from({ length: count }, (_, k) => ({ worker, startedAt: r.t0 - HOUR + k * MINUTE, endedAt: r.t0 - HOUR + k * MINUTE + ms })),
    );
  used("abe", 1, 100, 10 * MINUTE);
  used("deb", 2, 10, MINUTE);
  used("cal", 1, 200, MINUTE);
  used("bo", 1, 100, 20 * MINUTE);
  used("ada", 1, 100, 10 * MINUTE);
  const summary = usageSummary(r.world.ctx, { days: 1 });
  // deb by its two attempts; cal by its characters; bo by its time; abe before ada by name.
  assert.deepEqual(
    summary.byWorker.map((group) => group.key),
    ["deb", "cal", "bo", "abe", "ada"],
  );
});

test("two summaries share nothing: a count changed in one is not seen in the other", (t) => {
  const r = rig(t);
  r.seed({ id: "j-1", promptChars: 1 }, [{ worker: "ann", startedAt: r.t0, endedAt: r.t0 + MINUTE }]);
  const first = usageSummary(r.world.ctx, { days: 1 });
  first.attempts = 99;
  first.byOutcome.done = 99;
  first.byWorker[0].key = "changed";
  first.byDay.length = 0;
  assert.deepEqual(usageSummary(r.world.ctx, { days: 1 }).attempts, 1);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 1 }).byWorker.map((group) => group.key), ["ann"]);
  assert.equal(usageSummary(r.world.ctx, { days: 1 }).byDay.length, 1);
});
