// `tick done --usage` (§6.11, §6.18): the JSON itself, or the path of a file under the company folder that
// holds it. Only the shape is looked at; a refusal names what to fix and costs no attempt; a reason reports
// no usage.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { query } from "../../src/core/index.ts";
import { usageSummary } from "../../src/usage/index.ts";
import type { UsageSummary } from "../../src/usage/index.ts";
import { literal } from "../core/helpers/check.ts";
import { jobOf, rig } from "./helpers/rig.ts";

const REPORT = "# Report\n\nThe work is done.\n";
const USAGE = { model: "m-1", inputTokens: 12000, cachedTokens: 9000, outputTokens: 800, reasoningTokens: 0, costUsd: 0.04 };
const HOW = "--usage takes the JSON itself, or the path of a file under the company folder that holds it. tick done {id} --ok {file} --fail {reason} --usage {json}";

type Rig = ReturnType<typeof rig>;

/** What the row of the one attempt of a job keeps of its usage. */
function kept(r: Rig, id: string): unknown {
  const text = query(r.world.ctx.ledger, "SELECT reported FROM job_attempts WHERE jobId = ?", [id])[0]?.reported;
  return typeof text === "string" ? JSON.parse(text) : null;
}

test("6e. tick done --ok --usage: the JSON itself, then the path of a file that holds it; each on the row of its attempt, and none is no error", async (t) => {
  const r = rig(t);
  const inline = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(inline.writes[0], REPORT);
  const first = await r.run("tick", "done", inline.id, "--ok", inline.writes[0], "--usage", JSON.stringify(USAGE));
  assert.equal(first.code, 0, first.raw);
  assert.equal(jobOf(first.line).status, "done");
  assert.deepEqual(kept(r, inline.id), USAGE, "kept as it was given");

  // A long JSON is easier left in a file: under the company folder, relative to it or absolute.
  const fromFile = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(fromFile.writes[0], REPORT);
  r.write("company/state/usage.json", ` \n${JSON.stringify(USAGE)}\n`);
  const second = await r.run("tick", "done", fromFile.id, "--ok", fromFile.writes[0], "--usage", "company/state/usage.json");
  assert.equal(second.code, 0, second.raw);
  assert.deepEqual(kept(r, fromFile.id), USAGE);
  const absolute = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(absolute.writes[0], REPORT);
  const third = await r.run("tick", "done", absolute.id, "--ok", absolute.writes[0], "--usage", r.file("company/state/usage.json"));
  assert.equal(third.code, 0, third.raw);
  assert.deepEqual(kept(r, absolute.id), USAGE);

  // None: no error, and nothing reported.
  const silent = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(silent.writes[0], REPORT);
  assert.equal((await r.run("tick", "done", silent.id, "--ok", silent.writes[0])).code, 0);
  assert.equal(kept(r, silent.id), null);
  assert.deepEqual(usageSummary(r.world.ctx, { days: 7 }).reported, { attempts: 3, inputTokens: 36000, outputTokens: 2400, cachedTokens: 27000, reasoningTokens: 0, costUsd: 0.12 });
});

test("6f. --usage of another shape, or no JSON, or a file that cannot be read, or one too large: the error line names what to fix, and the job stays leased with its attempt", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], REPORT);
  r.write("company/state/too-large.json", "x".repeat(65537));
  r.write("company/state/not-json.json", "{oops");
  const cases: [string, string | RegExp][] = [
    // What is not JSON is taken for the path of a file.
    ["{not json", new RegExp("^--usage names a file that cannot be read: .*\. " + literal(HOW) + "$")],
    ["company/state/not-json.json", new RegExp("^--usage names a file that is not JSON: .*\\. " + literal(HOW) + "$")],
    ["[1, 2]", `the usage must be a JSON object with model, inputTokens and outputTokens; it may hold cachedTokens, reasoningTokens and costUsd: ${HOW}`],
    ['{"model":"m","inputTokens":-1,"outputTokens":1}', `the usage gives inputTokens: a whole number, 0 or more is needed (got -1): ${HOW}`],
    ['{"model":"m","inputTokens":1,"outputTokens":1,"outTokens":3}', `the usage holds "outTokens", which is no field of it: the fields are model, inputTokens, cachedTokens, outputTokens, reasoningTokens, costUsd: ${HOW}`],
    ['{"model":"m","inputTokens":1,"outputTokens":1,"costUsd":"0.04"}', `the usage gives costUsd: a number from 0 to 1000000000000000 is needed (got "0.04"): ${HOW}`],
    // Past the most a cost may be: kept, it would make a sum that is no number a line can print.
    ['{"model":"m","inputTokens":1,"outputTokens":1,"costUsd":1e300}', `the usage gives costUsd: a number from 0 to 1000000000000000 is needed (got 1e+300): ${HOW}`],
    ["company/state/nowhere.json", new RegExp("^--usage names a file that cannot be read: .*\. " + literal(HOW) + "$")],
    ["company/state/too-large.json", `--usage names a file of more than 65536 bytes. ${HOW}`],
    ["../outside.json", /company folder/],
  ];
  for (const [given, expected] of cases) {
    const refused = await r.run("tick", "done", task.id, "--ok", task.writes[0], "--usage", given);
    assert.equal(refused.code, 1, given);
    const error = String(refused.line.error);
    if (expected instanceof RegExp) assert.match(error, expected);
    else assert.equal(error, expected);
    assert.deepEqual([r.queue.get(task.id)?.status, r.queue.get(task.id)?.attempts], ["leased", 1], `${given}: the job stays with the worker, and no attempt is spent`);
  }
  assert.equal(kept(r, task.id), null);
  // Reported well at last, with the file that is neither too large nor missing — and with a byte order mark before its text, as an editor of Windows saves it.
  r.write("company/state/usage.json", `\uFEFF${JSON.stringify(USAGE)}`);
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0], "--usage", "company/state/usage.json");
  assert.equal(done.code, 0, done.raw);
  assert.deepEqual(kept(r, task.id), USAGE);
});

test("6g. --usage goes with --ok alone: with --fail it is refused, and a reason reports no usage", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  const refused = await r.run("tick", "done", task.id, "--fail", "no source", "--usage", JSON.stringify(USAGE));
  assert.equal(refused.code, 1);
  assert.equal(refused.line.error, `--usage goes with --ok alone. tick done {id} --ok {file} --fail {reason} --usage {json}`);
  assert.equal(r.queue.get(task.id)?.status, "leased");
  const failed = await r.run("tick", "done", task.id, "--fail", "no source");
  assert.equal(failed.code, 0, failed.raw);
  assert.equal(kept(r, task.id), null);
});

test("6h. a usage file written beside the report is a file the job does not name: the check of what a job wrote refuses the report until the file is taken away; one under company/state is not looked at", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], REPORT);
  // The folder of the report is a folder that check looks at (§6.2.8).
  r.write("company/reports/writer/usage.json", JSON.stringify(USAGE));
  const refused = await r.run("tick", "done", task.id, "--ok", task.writes[0], "--usage", "company/reports/writer/usage.json");
  assert.equal(refused.code, 1, refused.raw);
  assert.equal(refused.line.error, `${task.id} is not accepted: changed while the job was held, outside the files it names: company/reports/writer/usage.json. Take it away, then report again`);
  assert.deepEqual([r.queue.get(task.id)?.status, r.queue.get(task.id)?.attempts, kept(r, task.id)], ["leased", 1, null]);
  // Taken away, and the same usage given from the state folder, which that check leaves out.
  rmSync(r.file("company/reports/writer/usage.json"));
  r.write("company/state/usage.json", JSON.stringify(USAGE));
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0], "--usage", "company/state/usage.json");
  assert.equal(done.code, 0, done.raw);
  assert.deepEqual(kept(r, task.id), USAGE);
});

test("6i. the usage command: its one line carries what the workers reported, in all and by model, apart from what was measured", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], REPORT);
  assert.equal((await r.run("tick", "done", task.id, "--ok", task.writes[0], "--usage", JSON.stringify(USAGE))).code, 0);
  const line = await r.run("usage");
  assert.equal(line.code, 0, line.raw);
  assert.equal(line.raw.split("\n").length, 1, "one line");
  const usage = line.line.usage as UsageSummary;
  assert.deepEqual(usage.reported, { attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: 0, costUsd: 0.04 });
  assert.deepEqual(usage.byModel, [{ model: "m-1", attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: 0, costUsd: 0.04 }]);
  assert.deepEqual(usage.byRole.map((one) => one.reported.attempts), [1]);
  assert.deepEqual([usage.attempts, usage.byOutcome], [1, { running: 0, done: 1, failed: 0, "lease-expired": 0, cancelled: 0 }]);
});
