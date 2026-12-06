// The window of a summary: where it starts, what it keeps, and what it refuses. `days` counts back
// from now in days of 24 hours, and `since` is the same moment said another way. A job of a test has
// a role of its own, so `byRole` names the attempts a window kept.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import type { UsageFilter } from "../../src/usage/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { DAY, HOUR, MINUTE, NOTHING, rig } from "./helpers/rig.ts";

type Rig = ReturnType<typeof rig>;

/** Ends a job at a moment: it is taken five minutes before, and reported well at the moment. */
async function endsAt(r: Rig, job: Job, at: number): Promise<void> {
  r.at(at - 5 * MINUTE);
  r.take(job);
  r.at(at);
  await r.done(job);
}

test("a summary sums the last seven days unless days is given: what ended at that moment is in, and what ended a minute before is out", async (t) => {
  const r = rig(t);
  const now = r.t0 + 8 * DAY;
  const out = now - 7 * DAY - MINUTE;
  r.at(out - 5 * MINUTE);
  const jobs = { out: r.task({ role: "out" }), edge: r.task({ role: "edge" }), inside: r.task({ role: "inside" }), late: r.task({ role: "late" }) };
  await endsAt(r, jobs.out, out);
  await endsAt(r, jobs.edge, now - 7 * DAY);
  await endsAt(r, jobs.inside, now - 6 * DAY);
  await endsAt(r, jobs.late, now - MINUTE);
  r.at(now);

  // Of one usage the groups are in the order of their names.
  const kept = (filter: UsageFilter & { days?: number }) => usageSummary(r.world.ctx, filter).byRole.map((group) => group.key);
  assert.deepEqual(kept({}), ["edge", "inside", "late"]);
  assert.deepEqual(kept({ days: 7 }), ["edge", "inside", "late"]);
  assert.deepEqual(kept({ days: 8 }), ["edge", "inside", "late", "out"]);
  // The moment the window starts is in it.
  assert.deepEqual(kept({ days: 6 }), ["inside", "late"]);
  assert.deepEqual(kept({ days: 1 }), ["late"]);
  assert.deepEqual(kept({ days: 0 }), []);
});

test("days and since together: the later moment keeps, as the narrower", async (t) => {
  const r = rig(t);
  const now = r.t0 + 12 * HOUR;
  r.at(now - 5 * HOUR - 5 * MINUTE);
  const jobs = { far: r.task({ role: "far" }), near: r.task({ role: "near" }), last: r.task({ role: "last" }) };
  await endsAt(r, jobs.far, now - 5 * HOUR);
  await endsAt(r, jobs.near, now - 3 * HOUR);
  await endsAt(r, jobs.last, now - 5 * MINUTE);
  r.at(now);

  const kept = (filter: UsageFilter & { days?: number }) => usageSummary(r.world.ctx, filter).byRole.map((group) => group.key);
  assert.deepEqual(kept({ since: iso(now - 4 * HOUR) }), ["last", "near"]);
  // `since` is later than a day back: it keeps.
  assert.deepEqual(kept({ days: 1, since: iso(now - 4 * HOUR) }), ["last", "near"]);
  // A day back is later than `since`: the day keeps.
  assert.deepEqual(kept({ days: 1, since: iso(now - 30 * HOUR) }), ["far", "last", "near"]);
  assert.deepEqual(kept({ since: iso(now - 30 * HOUR) }), ["far", "last", "near"]);
});

test("since alone reaches no further back than seven days: days says how far", async (t) => {
  const r = rig(t);
  const now = r.t0 + 9 * DAY;
  r.at(now - 8 * DAY - 5 * MINUTE);
  const old = r.task({ role: "old" });
  await endsAt(r, old, now - 8 * DAY);
  r.at(now);
  const kept = (filter: UsageFilter & { days?: number }) => usageSummary(r.world.ctx, filter).byRole.map((group) => group.key);
  // Seven days is the window when `days` is not given, whatever `since` says.
  assert.deepEqual(kept({ since: iso(now - 9 * DAY) }), []);
  assert.deepEqual(kept({ days: 9, since: iso(now - 9 * DAY) }), ["old"]);
});

test("days: 0 keeps what ended at now, and nothing before", async (t) => {
  const r = rig(t);
  r.at(r.t0 - 10 * MINUTE);
  const earlier = r.task({ role: "earlier" });
  const exact = r.task({ role: "exact" });
  r.take(earlier);
  r.at(r.t0 - MINUTE);
  await r.done(earlier);
  r.take(exact);
  r.at(r.t0);
  await r.done(exact);
  const kept = () => usageSummary(r.world.ctx, { days: 0 }).byRole.map((group) => group.key);
  assert.deepEqual(kept(), ["exact"]);
  // The clock moves on, and the same call keeps nothing.
  r.at(r.t0 + 1);
  assert.deepEqual(kept(), []);
});

test("a sum is never cut by a limit nobody gave; a limit that is given narrows the rows that are summed", (t) => {
  const r = rig(t);
  r.seed(
    { id: "j-many", promptChars: 3 },
    Array.from({ length: 520 }, (_, index) => ({ worker: `w${String(index).padStart(3, "0")}`, startedAt: r.t0 + index, endedAt: r.t0 + index })),
  );
  const all = usageSummary(r.world.ctx, { days: 1 });
  assert.equal(all.attempts, 520, "a list would stop at 500: a sum does not");
  assert.equal(usageRows(r.world.ctx, { since: iso(r.t0 - DAY) }).length, 500);
  // A breakdown holds fifty groups: of one usage, in the order of their names.
  assert.deepEqual(
    all.byWorker.map((group) => group.key),
    Array.from({ length: 50 }, (_, index) => `w${String(index).padStart(3, "0")}`),
  );

  // The newest hundred rows are the workers 420 to 519.
  const top = usageSummary(r.world.ctx, { days: 1, limit: 100 });
  assert.equal(top.attempts, 100);
  assert.deepEqual(
    top.byWorker.map((group) => group.key),
    Array.from({ length: 50 }, (_, index) => `w${String(420 + index).padStart(3, "0")}`),
  );
  // The filter keeps its rows first, and the limit cuts what is left.
  assert.deepEqual(usageSummary(r.world.ctx, { days: 1, limit: 0 }), NOTHING);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 1, worker: "w519", limit: 0 }), NOTHING);
  assert.equal(usageSummary(r.world.ctx, { days: 1, worker: "w519" }).attempts, 1);
});

test("days that is not a whole number from 0 on is refused, with what was given", (t) => {
  const r = rig(t);
  const shape = "days must be a whole number from 0 to 100000000 (got ";
  const given: [unknown, string][] = [
    [-1, "-1"],
    [1.5, "1.5"],
    [Number.NaN, "NaN"],
    [Number.POSITIVE_INFINITY, "Infinity"],
    [100_000_001, "100000001"],
    ["7", '"7"'],
  ];
  for (const [days, shown] of given) {
    refusal(() => usageSummary(r.world.ctx, { days: days as number }), 400, `${shape}${shown}): give how many days back the usage is summed`);
  }
  // The furthest a window can start is still a moment: a hundred million days.
  assert.deepEqual(usageSummary(r.world.ctx, { days: 100_000_000 }), NOTHING);
});
