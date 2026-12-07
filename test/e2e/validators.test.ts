// The validators of the example, at work (docs/ARCHITECTURE.md, section 7.14, test 3): what a worker
// wrote is checked by code before the job is accepted, and a refusal names the file and what to fix.
// All of it is on the clock of the test and in the process of the test: the kernel, the module of the
// company and the ledger. No model is called.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { getRun, retryRun, startRun } from "../../src/index.ts";
import type { Job } from "../../src/index.ts";
import { rejection } from "../core/helpers/check.ts";
import { AT_THE_GATE, jobOfStage, stages, standing, tickRows, waitRun, waitTick } from "./helpers/pass.ts";
import { body, rig } from "./helpers/rig.ts";
import { offer, refusedReport, takenTask } from "./helpers/work.ts";

const MINUTE = 60_000;
/** The name of the worker that reports. */
const ANN = "ann";
/** What the validator of the researcher asks for, as its two messages name it. */
const NO_PART = `the report has no "## Findings" part: add the heading, and one finding a line under it`;
const EMPTY_PART = `the "## Findings" part is empty: write one finding a line under the heading, each with the file it came from`;
/** What the validator of the reviewer says of the reasons. */
const NO_REASONS = "reasons must be an array with at least one text, none empty: name the line of the text each reason is about";

/** The day of a moment as a file name of the example writes it: from the calendar of the machine's zone, read through the clock of the test. */
function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** A text as a regular expression that matches that text and nothing else. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("3. the validators: a report without ## Findings is refused with a message that names it; a verdict that is not JSON is refused", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const day = localDay(r.clock.now());

  // A task of the researcher, taken by a worker. Its report has no `## Findings` part: refused, and the message names the part and what to give.
  const first = takenTask(r, app, "researcher", "# A report\n\nNothing was found today.\n", ANN);
  assert.equal(first.file, `company/reports/researcher/${day}-${first.job.id}.md`, "the report of a task, by the day and by the job");
  await refusedReport(app, first.job, first.file, `${first.job.id} is not accepted: ${first.file}: ${NO_PART}`);

  // The worker fixes what the message names and reports again: accepted, with its weight.
  r.write(first.file, "# A report\n\n## Findings\n\n- One finding, from the file it names.\n");
  const done = await offer(app, first.job, first.file);
  assert.deepEqual([done.status, done.attempts, done.error, done.result], ["done", 1, null, { file: first.file, bytes: statSync(r.file(first.file)).size, todos: [] }]);
  assert.deepEqual(
    app.queue
      .list({ kind: "task" })
      .map((job) => [job.id, job.status])
      .reverse(),
    [[first.job.id, "done"]],
    "no second job was made: the refusal wrote nothing",
  );

  // A `## Findings` part with nothing under it is refused too, with the other message.
  const empty = takenTask(r, app, "researcher", "# A report\n\n## Findings\n\n## Sources\n\n- a-file.md\n", ANN);
  await refusedReport(app, empty.job, empty.file, `${empty.job.id} is not accepted: ${empty.file}: ${EMPTY_PART}`);
  r.write(empty.file, "## Findings\n\n- One finding.\n");
  assert.equal((await offer(app, empty.job, empty.file)).status, "done");

  // A heading is read as markdown writes it: in any case, at any level, and with a closing run of marks.
  for (const heading of ["## findings", "### Findings", "###### FINDINGS ##", "   ## Findings   "]) {
    const one = takenTask(r, app, "researcher", `# A report\n\n${heading}\n\n- One finding.\n`, ANN);
    assert.equal((await offer(app, one.job, one.file)).status, "done", `"${heading}" is the part`);
  }
  // What is not the heading: another word, a word after it, a line that only mentions it, and a heading inside a block of code.
  for (const text of ["## The findings\n\n- One finding.\n", "## Finding\n\n- One finding.\n", "It all went under ## Findings yesterday.\n\n- One finding.\n", "```\n## Findings\n```\n\n- One finding.\n"]) {
    const one = takenTask(r, app, "researcher", text, ANN);
    await refusedReport(app, one.job, one.file, `${one.job.id} is not accepted: ${one.file}: ${NO_PART}`);
  }

  // A verdict that is not JSON is refused, and the message carries what the parser said: on one line, since the parser quotes a part of the file.
  const notJson = takenTask(r, app, "reviewer", "maybe\n", ANN);
  assert.equal(notJson.file, `company/reports/reviewer/${day}-${notJson.job.id}.json`);
  const refusal = await refusedReport(
    app,
    notJson.job,
    notJson.file,
    new RegExp(`^${notJson.job.id} is not accepted: ${literal(notJson.file)}: the verdict is not JSON \\([^\\r\\n]+\\): write a JSON object with "verdict" and "reasons"$`),
  );
  assert.match(refusal.message, /the verdict is not JSON \(Unexpected token/);
  assert.equal(/[\r\n]/.test(refusal.message), false, "a refusal is one line: it goes into the error of a job and into the event log");
  // The worker writes a verdict, and the same job is accepted.
  r.write(notJson.file, '{\n  "verdict": "accept",\n  "reasons": ["The text stands as it is."]\n}\n');
  assert.equal((await offer(app, notJson.job, notJson.file)).status, "done");

  // JSON that is not a verdict: each problem is named, and all of them in the one refusal (section 6.2.8).
  const refusedVerdict = async (text: string, problems: string[]): Promise<void> => {
    const one = takenTask(r, app, "reviewer", text, ANN);
    await refusedReport(app, one.job, one.file, `${one.job.id} is not accepted: ${problems.map((problem) => `${one.file}: ${problem}`).join("; ")}`);
  };
  await refusedVerdict("[]\n", ['the verdict must be a JSON object with "verdict" and "reasons" (got [])']);
  await refusedVerdict("null\n", ['the verdict must be a JSON object with "verdict" and "reasons" (got null)']);
  await refusedVerdict('{"verdict":"maybe","reasons":[]}\n', ['verdict must be one of "accept", "revise", "reject" (got "maybe")', NO_REASONS]);
  await refusedVerdict("{}\n", ['verdict must be one of "accept", "revise", "reject" (got undefined)', NO_REASONS]);
  await refusedVerdict('{"verdict":"revise"}\n', [NO_REASONS]);
  await refusedVerdict('{"verdict":"reject","reasons":["Line 3 names no file.",""]}\n', [NO_REASONS]);
  await refusedVerdict('{"verdict":"accept","reasons":[3]}\n', [NO_REASONS]);
  await refusedVerdict('{"verdict":3,"reasons":["A reason."]}\n', ['verdict must be one of "accept", "revise", "reject" (got 3)']);

  // Each of the three verdicts is accepted, with its reasons.
  for (const word of ["accept", "revise", "reject"]) {
    const one = takenTask(r, app, "reviewer", `{"verdict":"${word}","reasons":["The second finding names no file."]}\n`, ANN);
    assert.equal((await offer(app, one.job, one.file)).status, "done", word);
  }
});

test("a verdict the validator refuses three times: the tick fails for good, the stage and the run fail with the message that names the file, and a retried run gets a new tick", async (t) => {
  const r = rig(t);
  const app = await r.open({ lookMs: 20 });
  const served = await r.serve({ app });
  const { ctx } = app;
  const run = startRun(ctx, { pipeline: "brief", origin: "operator" });
  const id = run.id;
  const draftTick = await waitTick(ctx, id, "draft");
  const draft = `company/runs/${id}/draft.md`;
  const verdict = `company/runs/${id}/verdict.json`;
  app.queue.lease(draftTick, ANN);
  r.write(draft, "# A draft\n\n## Findings\n\n- One finding.\n");
  assert.equal((await offer(app, app.queue.get(draftTick) as Job, draft)).status, "done");
  const reviewTick = await waitTick(ctx, id, "review");

  // Three attempts. Each is refused with a message that names the file, and each is reported as failed by the worker with that message; the backoff passes between two (section 6.2.6).
  let last = "";
  for (const [attempt, backoff] of [[1, 0], [2, 1], [3, 5]]) {
    r.clock.advance(backoff * MINUTE);
    app.queue.lease(reviewTick, ANN);
    r.write(verdict, "maybe\n");
    last = (await rejection(() => offer(app, app.queue.get(reviewTick) as Job, verdict), "refused", /the verdict is not JSON/)).message;
    app.queue.fail(reviewTick, last);
    const after = app.queue.get(reviewTick) as Job;
    assert.deepEqual([after.status, after.attempts], [attempt < 3 ? "queued" : "failed", attempt], `after attempt ${attempt}`);
  }
  const failed = app.queue.get(reviewTick) as Job;
  assert.deepEqual([failed.status, failed.error], ["failed", `after 3 attempts: ${last}`]);
  assert.ok(last.startsWith(`${reviewTick} is not accepted: ${verdict}: the verdict is not JSON (`), last);

  // The tick fails for good, the stage with it and the run; the gate is never reached. The error on each is the message that says what to fix.
  await waitRun(ctx, id, "failed");
  assert.deepEqual(standing(ctx, id), [
    ["draft", "done"],
    ["review", "failed"],
    ["release", "skipped"],
  ]);
  assert.equal(stages(ctx, id)[1]?.error, `job ${reviewTick} failed: after 3 attempts: ${last}`);
  assert.equal(getRun(ctx, id)?.error, stages(ctx, id)[1]?.error, "the run carries the error of the stage that failed it");
  assert.equal(/[\r\n]/.test(getRun(ctx, id)?.error ?? ""), false, "the error of the run is one line");
  assert.equal(jobOfStage(ctx, id, "release"), null, "no to-do was opened at a gate the run never reached");
  // Health says what is wrong on the board, and what to do. The tick that failed is the run's to retry: no finding speaks of a job (section 6.20).
  const health = body<{ findings: { code: string; severity: string; message: string; fix: string }[] }>(await served.get("/api/health"));
  assert.deepEqual(health.findings.map((one) => [one.code, one.severity, one.fix]), [["run.failed", "warning", `foreman run retry ${id}`]]);
  assert.match(health.findings[0]?.message ?? "", /^Run r-\d+ failed at stage review: job j-\d+ failed: after 3 attempts: j-\d+ is not accepted: company\/runs\/r-\d+\/verdict\.json: the verdict is not JSON \(/);

  // Retried by the operator: the failed stage begins again with a new tick. A good verdict carries the run to the gate.
  assert.equal(retryRun(ctx, id).status, "queued");
  const again = await waitTick(ctx, id, "review");
  assert.notEqual(again, reviewTick, "a new tick: the one that failed belongs to the attempt that ended");
  assert.equal(app.queue.get(reviewTick)?.status, "failed", "the tick that failed is left as it is");
  app.queue.lease(again, ANN);
  r.write(verdict, '{"verdict":"revise","reasons":["The draft has one finding, and a brief needs more than one."]}\n');
  assert.equal((await offer(app, app.queue.get(again) as Job, verdict)).status, "done");
  await waitRun(ctx, id, "waiting");
  assert.deepEqual(standing(ctx, id), AT_THE_GATE);
  assert.deepEqual(
    tickRows(ctx, id).map((row) => [row.id, row.stage, row.status, row.attempts]),
    [
      [draftTick, "draft", "done", 1],
      [reviewTick, "review", "failed", 3],
      [again, "review", "done", 1],
    ],
  );
  assert.deepEqual(
    stages(ctx, id).map((stage) => [stage.name, stage.status, stage.attempts, stage.error]),
    [
      ["draft", "done", 1, null],
      ["review", "done", 2, null],
      ["release", "waiting", 1, null],
    ],
    "the stage began again: its count of attempts says so, and its error is gone",
  );
});
