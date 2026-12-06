// The day of a usage row is the local day of its start (§7.9), from the calendar of the machine's
// zone. Every moment here is built from that calendar, as a local time is read, so these tests say
// the same in every zone; and the window of a summary is a span of time, which is the same in every
// zone too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { local, MINUTE, rig } from "./helpers/rig.ts";

test("a day is the local day of the start: an attempt that began before local midnight and ended after it is of the day it began", async (t) => {
  const r = rig(t);
  // The last ten minutes of January and the first ten of February.
  const before = local(2026, 0, 31, 23, 50);
  const after = local(2026, 1, 1, 0, 10);
  r.at(before);
  const job = r.task({ role: "night" });
  r.take(job);
  r.at(after);
  await r.done(job);
  assert.equal(usageRows(r.world.ctx)[0].endedAt, iso(after), "the row says when it ended");
  const summary = usageSummary(r.world.ctx, { days: 1 });
  assert.deepEqual(
    summary.byDay.map((group) => [group.key, group.attempts, group.wallMs]),
    [["2026-01-31", 1, 20 * MINUTE]],
  );
});

test("a day is written YYYY-MM-DD, with the month and the day in two figures", async (t) => {
  const r = rig(t);
  const noon = local(2026, 8, 5, 12);
  r.at(noon);
  const job = r.task({ role: "fall" });
  r.take(job);
  r.at(noon + MINUTE);
  await r.done(job);
  assert.deepEqual(
    usageSummary(r.world.ctx, { days: 1 }).byDay.map((group) => group.key),
    ["2026-09-05"],
  );
});

test("the window is a span of time and not days of the calendar: ten past midnight, days: 1 still sums what ended the evening before", async (t) => {
  const r = rig(t);
  r.at(local(2026, 1, 3, 12));
  const early = r.task({ role: "early" });
  const late = r.task({ role: "late" });
  const fresh = r.task({ role: "fresh" });
  // Five past midnight on the fourth: a day and five minutes before now.
  r.at(local(2026, 1, 4, 0, 0));
  r.take(early);
  r.at(local(2026, 1, 4, 0, 5));
  await r.done(early);
  // Twenty minutes before midnight.
  r.at(local(2026, 1, 4, 23, 45));
  r.take(late);
  r.at(local(2026, 1, 4, 23, 50));
  await r.done(late);
  // Five past midnight on the fifth.
  r.at(local(2026, 1, 5, 0, 0));
  r.take(fresh);
  r.at(local(2026, 1, 5, 0, 5));
  await r.done(fresh);
  r.at(local(2026, 1, 5, 0, 10));

  const kept = (days: number) => usageSummary(r.world.ctx, { days }).byRole.map((group) => group.key);
  assert.deepEqual(kept(1), ["fresh", "late"]);
  assert.deepEqual(kept(2), ["early", "fresh", "late"]);
  // Two local days: the work of the evening is of the fourth, though it is summed with the fifth.
  assert.deepEqual(
    usageSummary(r.world.ctx, { days: 1 }).byDay.map((group) => [group.key, group.attempts]),
    [
      ["2026-02-04", 1],
      ["2026-02-05", 1],
    ],
  );
});
