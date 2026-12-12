// What the workers reported, as the usage reads it (§6.11): on the row, in the sums and in the breakdowns: summed
// on its own, beside the characters and the time, and never with them. The sums are checked against rows added up
// by hand, and never against the area's own arithmetic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import type { ReportedUsage } from "../../src/jobs/index.ts";
import type { UsageSummary } from "../../src/usage/index.ts";
import { usageRows, usageSummary } from "../../src/usage/index.ts";
import { addUp, DAY, fold, MINUTE, NO_REPORT, rig } from "./helpers/rig.ts";

const A: ReportedUsage = { model: "m-a", inputTokens: 100, cachedTokens: 60, outputTokens: 10, reasoningTokens: null, costUsd: 0.04 };
const B: ReportedUsage = { model: "m-b", inputTokens: 1000, cachedTokens: null, outputTokens: 50, reasoningTokens: 5, costUsd: null };
const OF_B = { attempts: 1, inputTokens: 1000, outputTokens: 50, cachedTokens: null, reasoningTokens: 5, costUsd: null };
const OF_A = { attempts: 1, inputTokens: 100, outputTokens: 10, cachedTokens: 60, reasoningTokens: null, costUsd: 0.04 };

/** The counts of a summary without its breakdowns. */
function counts(summary: UsageSummary) {
  const { byRole: _roles, byWorker: _workers, byDay: _days, byModel: _models, ...counted } = summary;
  return counted;
}

test("a row carries what its worker reported; null where none was reported, and where what the row holds is no usage", async (t) => {
  const r = rig(t);
  const said = r.task();
  r.take(said, "ann");
  r.at(r.t0 + MINUTE);
  await r.done(said, A);
  const silent = r.task();
  r.take(silent, "bob");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(silent);
  // Written by hand: a row that holds another shape, as a ledger written by hand may.
  r.seed({ id: "j-odd" }, [{ worker: "ann", startedAt: r.t0, endedAt: r.t0 + MINUTE, reported: A }]);
  execute(r.world.ctx.ledger, "UPDATE job_attempts SET reported = '{\"model\": 5}' WHERE jobId = 'j-odd'");
  r.seed({ id: "j-broken" }, [{ worker: "ann", startedAt: r.t0 }]);
  execute(r.world.ctx.ledger, "UPDATE job_attempts SET reported = 'not json' WHERE jobId = 'j-broken'");
  assert.deepEqual(Object.fromEntries(usageRows(r.world.ctx).map((row) => [row.jobId, row.reported])), { "j-broken": null, "j-odd": null, [silent.id]: null, [said.id]: A });
  // A filter keeps rows, and what they carry with them.
  assert.deepEqual(usageRows(r.world.ctx, { worker: "ann" }).map((row) => row.reported === null), [true, true, false]);
});

test("the sums: what was measured and what was reported each on its own, and no count says a worker gave what none gave", async (t) => {
  const r = rig(t);
  const a = r.task({ prompt: "x".repeat(10) });
  const b = r.task({ prompt: "x".repeat(20) });
  const silent = r.task({ prompt: "x".repeat(30) });
  r.take(a, "ann");
  r.at(r.t0 + MINUTE);
  await r.done(a, A);
  r.take(b, "bob");
  r.at(r.t0 + 3 * MINUTE);
  await r.done(b, B);
  r.take(silent, "bob");
  r.at(r.t0 + 4 * MINUTE);
  await r.done(silent);

  const summary = usageSummary(r.world.ctx, { days: 7 });
  assert.deepEqual([summary.attempts, summary.promptChars, summary.wallMs], [3, 60, 4 * MINUTE], "what the kernel measured");
  assert.deepEqual(summary.reported, { attempts: 2, inputTokens: 1100, outputTokens: 60, cachedTokens: 60, reasoningTokens: 5, costUsd: 0.04 }, "what the workers said, and nothing of the rest");
  assert.deepEqual(summary.byRole.map((group) => group.reported), [{ attempts: 2, inputTokens: 1100, outputTokens: 60, cachedTokens: 60, reasoningTokens: 5, costUsd: 0.04 }]);
  // Bob's two attempts are in his count of the measured; the one that reported nothing is in no count of his reports.
  assert.deepEqual(summary.byWorker.map((group) => [group.key, group.attempts, group.reported]), [["bob", 2, OF_B], ["ann", 1, OF_A]]);
  assert.deepEqual(summary.byModel, [{ model: "m-b", ...OF_B }, { model: "m-a", ...OF_A }]);

  // The sums are the sums of the rows of the same window, and each breakdown adds up to them, reports apart.
  const rows = usageRows(r.world.ctx, { since: iso(r.t0 - DAY) });
  assert.deepEqual(counts(summary), fold(rows));
  for (const groups of [summary.byRole, summary.byWorker, summary.byDay]) assert.deepEqual(addUp(groups), fold(rows));
  assert.deepEqual(
    summary.byModel.reduce((total, group) => ({ attempts: total.attempts + group.attempts, inputTokens: total.inputTokens + group.inputTokens }), { attempts: 0, inputTokens: 0 }),
    { attempts: 2, inputTokens: 1100 },
  );
});

test("a filter narrows the reports with the rows: one worker's, one role's, one job's", async (t) => {
  const r = rig(t);
  const a = r.task();
  const b = r.task();
  r.take(a, "ann");
  await r.done(a, A);
  r.take(b, "bob");
  await r.done(b, B);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 7, worker: "ann" }).reported, OF_A);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 7, jobId: b.id }).reported, OF_B);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 7, role: "nobody" }).reported, NO_REPORT);
});

test("what was added as doubles is given to nine places: costs whose sum is not exact are shown as their sum", async (t) => {
  const r = rig(t);
  const first = r.task();
  const second = r.task();
  const cheap: ReportedUsage = { model: "m", inputTokens: 1, cachedTokens: null, outputTokens: 1, reasoningTokens: null, costUsd: 0.1 };
  r.take(first, "ann");
  r.at(r.t0 + MINUTE);
  await r.done(first, cheap);
  r.take(second, "ann");
  r.at(r.t0 + 2 * MINUTE);
  await r.done(second, { ...cheap, costUsd: 0.2 });
  assert.equal(0.1 + 0.2 === 0.3, false, "the sum of the two is not exact as a double is");
  const summary = usageSummary(r.world.ctx, { days: 7 });
  assert.equal(summary.reported.costUsd, 0.3);
  assert.equal(summary.byWorker[0].reported.costUsd, 0.3);
  assert.equal(summary.byRole[0].reported.costUsd, 0.3);
  assert.equal(summary.byModel[0].costUsd, 0.3);
});

test("byModel holds fifty models at the most, the most reported first; a model nobody reports twice ranks by its tokens, then by name", (t) => {
  const r = rig(t);
  const reported = (model: string, inputTokens: number): ReportedUsage => ({ model, inputTokens, cachedTokens: null, outputTokens: 0, reasoningTokens: null, costUsd: null });
  // Two attempts of one model, and fifty-five others; the fifty-first and on are left out.
  r.seed({ id: "j-twice" }, [
    { worker: "ann", startedAt: r.t0 - 10, endedAt: r.t0 - 9, reported: reported("m-twice", 1) },
    { worker: "ann", startedAt: r.t0 - 8, endedAt: r.t0 - 7, reported: reported("m-twice", 1) },
  ]);
  for (let n = 1; n <= 55; n += 1) r.seed({ id: `j-${n}` }, [{ worker: "ann", startedAt: r.t0 - 1000 + n, endedAt: r.t0 - 999 + n, reported: reported(`m-${String(n).padStart(2, "0")}`, 100 - n) }]);
  // An attempt that reported nothing is in no group of the models.
  r.seed({ id: "j-silent" }, [{ worker: "ann", startedAt: r.t0 - 5, endedAt: r.t0 - 4 }]);
  const { byModel } = usageSummary(r.world.ctx, { days: 7 });
  assert.equal(byModel.length, 50);
  assert.deepEqual(byModel.slice(0, 3).map((group) => [group.model, group.attempts]), [
    ["m-twice", 2],
    ["m-01", 1],
    ["m-02", 1],
  ]);
  // Of one usage, by name: the last kept are…
  assert.deepEqual(byModel.slice(-2).map((group) => group.model), ["m-48", "m-49"]);
});
