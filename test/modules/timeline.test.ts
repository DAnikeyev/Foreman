// The timeline of the drawer of a job and of the drawer of a run (§6.11, §7.12): what the log says and what
// the rows of the attempts and of the stages add, in one list, oldest first. A refusal is kept on the row
// of the attempt that runs, and nowhere else (D100), so the timeline is the one place where it is read.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { execute, iso, nextId } from "../../src/core/index.ts";
import { MOST_REFUSALS } from "../../src/jobs/index.ts";
import { refused } from "../jobs/helpers/queue.ts";
import { fill } from "./helpers/company.ts";
import { elements, text } from "./helpers/markup.ts";
import { asks, ESCAPED, forbidden, unsaid } from "./helpers/page.ts";
import { HOSTILE, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const MINUTE = 60_000;
/** A minute of the clock of the test, in the words of the page: the clock begins at nine. */
const said = (minute: number): string => `2026-01-15 ${String(9 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}Z`;

/** A task of the writer whose report is `company/reports/writer/{id}.md`. */
function task(r: Rig): ReturnType<Rig["queue"]["enqueue"]> {
  const id = nextId(r.ctx, "job");
  return r.queue.enqueue({ id, kind: "task", role: "writer", title: "Writes the report", prompt: "Write the report.", task: ["Write the report."], writes: [{ path: `company/reports/writer/${id}.md`, shape: "A report" }], origin: "operator" });
}

/** What stands under one heading of a drawer, up to the next. */
const under = (html: string, heading: string): string => html.split(`<h3>${heading}</h3>`)[1]?.split("<h3>")[0] ?? "";

/** The lines of the timeline of a drawer, each without the number of its event: the log numbers its lines, a row does not. */
const lines = (html: string): string[] => elements(under(html, "The timeline").split("</ol>")[0] ?? "", "li").map((one) => text(one.inner).replace(/^\d+ /, ""));

/** Writes a job's report under the root. */
function write(r: Rig, path: string): void {
  const file = join(r.world.root, ...path.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "# Report\n\nWritten.\n");
}

test("the drawer of a job ends with its timeline: the lines of the log and what the row of its attempt adds, oldest first, with every refusal its report met", async (t) => {
  const r = await rig(t);
  const job = task(r);
  const report = job.writes[0];
  const lead = `${job.id} is not accepted: `;
  r.world.clock.advance(MINUTE);
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(MINUTE);
  // The report is not there yet: the refusal is kept on the row of the attempt, and the drawer is where it is read.
  await refused(() => r.queue.complete(job.id, report), 409, `${lead}${report}: missing`);
  r.world.clock.advance(MINUTE);
  write(r, report);
  assert.equal((await r.queue.complete(job.id, report)).status, "done");

  const found = r.drawer("job", job.id);
  assert.ok(found !== undefined, "the drawer of the job");
  assert.deepEqual(unsaid(found.html), []);
  assert.deepEqual(forbidden(found.html), []);
  assert.deepEqual(asks(found.html).post, [], "the timeline asks the page for nothing");
  // The log says what became of the job. The row of the attempt says what its report was refused by, at its moment, and how long it ran;
  // its end comes before the line of the log that shares its moment, for the attempt ends before the log says the job is done.
  assert.deepEqual(lines(found.html), [
    `${said(0)} job.created ${job.id} queued: writer — Writes the report (operator) ${job.id}`,
    `${said(1)} job.leased ${job.id} leased by ann (attempt 1) ${job.id}`,
    `${said(2)} report refused: ${lead}${report}: missing`,
    `${said(3)} attempt 1 with ann: accepted, 2 min 0 s`,
    `${said(3)} job.done ${job.id} done: writer — Writes the report ${job.id}`,
  ]);
  // The refusal is in the words of the page, in the tone of what went wrong.
  assert.ok(found.html.includes(`<span class="small bad">report refused: ${lead}${report}: missing</span>`));
  assert.ok(text(found.html).includes("The timeline"), "the timeline has its heading");
  // Asked of the server, it answers what the card rendered, and the drawer asks for nothing: reading a job changes nothing.
  const answer = await r.get(`/api/drawer/job/${job.id}`);
  assert.equal(answer.status, 200);
});

test("an attempt that runs is the last line of the timeline, with how long it has run so far; a refusal of an earlier moment stands at it", async (t) => {
  const r = await rig(t);
  const job = task(r);
  const report = job.writes[0];
  r.world.clock.advance(MINUTE);
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(MINUTE);
  await refused(() => r.queue.complete(job.id, report), 409, `${job.id} is not accepted: ${report}: missing`);
  r.world.clock.advance(3 * MINUTE);
  const found = r.drawer("job", job.id);
  assert.ok(found !== undefined);
  assert.deepEqual(lines(found.html), [
    `${said(0)} job.created ${job.id} queued: writer — Writes the report (operator) ${job.id}`,
    `${said(1)} job.leased ${job.id} leased by ann (attempt 1) ${job.id}`,
    `${said(2)} report refused: ${job.id} is not accepted: ${report}: missing`,
    `${said(5)} attempt 1 with ann: running, 4 min 0 s so far`,
  ]);
});

test("every attempt of a job has its lines; the last twenty refusals are kept and the first of them says how many went before", async (t) => {
  const r = await rig(t);
  const job = task(r);
  const report = job.writes[0];
  const lead = `${job.id} is not accepted: `;
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(2 * MINUTE);
  r.queue.fail(job.id, "no source");
  r.world.clock.advance(MINUTE);
  r.queue.leaseNext({ worker: "ben" });
  // Twenty-one reports, each refused: the row keeps the last twenty and says of the one that went before them.
  for (let n = 0; n <= MOST_REFUSALS; n += 1) await refused(() => r.queue.complete(job.id, report), 409, `${lead}${report}: missing`);
  r.world.clock.advance(MINUTE);
  write(r, report);
  assert.equal((await r.queue.complete(job.id, report)).status, "done");
  const found = r.drawer("job", job.id);
  assert.ok(found !== undefined);
  const kept = `${said(3)} report refused: ${lead}${report}: missing`;
  assert.deepEqual(lines(found.html), [
    `${said(0)} job.created ${job.id} queued: writer — Writes the report (operator) ${job.id}`,
    `${said(0)} job.leased ${job.id} leased by ann (attempt 1) ${job.id}`,
    `${said(2)} attempt 1 with ann: failed, 2 min 0 s`,
    `${said(2)} job.requeued ${job.id} back in the queue, next attempt in 1 min (after 1 attempt: no source) ${job.id}`,
    `${said(3)} job.leased ${job.id} leased by ben (attempt 2) ${job.id}`,
    `${kept} (1 before it are not kept)`,
    ...Array.from({ length: MOST_REFUSALS - 1 }, () => kept),
    `${said(4)} attempt 2 with ben: accepted, 1 min 0 s`,
    `${said(4)} job.done ${job.id} done: writer — Writes the report ${job.id}`,
  ]);
});

test("a message that a hand wrote on the row of an attempt is shown as the text it is, and never as markup; a job with nothing in the log says so", async (t) => {
  const r = await rig(t);
  const job = task(r);
  r.queue.lease(job.id, "ann");
  const message = `${job.id} is not accepted: ${HOSTILE}`;
  execute(r.ctx.ledger, "UPDATE job_attempts SET refusals = ? WHERE jobId = ? AND attempt = 1", [JSON.stringify({ all: 1, last: [{ at: iso(r.world.clock.now()), message }] }), job.id]);
  const found = r.drawer("job", job.id);
  assert.ok(found !== undefined);
  assert.deepEqual(lines(found.html), [
    `${said(0)} job.created ${job.id} queued: writer — Writes the report (operator) ${job.id}`,
    `${said(0)} job.leased ${job.id} leased by ann (attempt 1) ${job.id}`,
    // A refusal comes after the lines of the log of its moment: it met a report made once the job was leased.
    `${said(0)} report refused: ${message}`,
    `${said(0)} attempt 1 with ann: running, 0 ms so far`,
  ]);
  assert.ok(found.html.includes(ESCAPED), "the message is escaped as every text is");
  assert.equal(found.html.includes("<script"), false);
  assert.deepEqual(forbidden(found.html), []);
  // The log taken away, as a ledger written by hand may be: what the rows say is still said, each at its moment.
  execute(r.ctx.ledger, "DELETE FROM events WHERE jobId = ?", [job.id]);
  assert.deepEqual(lines(r.drawer("job", job.id)?.html ?? ""), [`${said(0)} report refused: ${message}`, `${said(0)} attempt 1 with ann: running, 0 ms so far`]);
  // A job with no line in the log and no attempt: the timeline says that nothing is in the log yet.
  const quiet = task(r);
  execute(r.ctx.ledger, "DELETE FROM events WHERE jobId = ?", [quiet.id]);
  assert.equal(text(under(r.drawer("job", quiet.id)?.html ?? "", "The timeline")), "Nothing is in the log yet.");
});

test("the drawer of a run ends with its timeline: the lines of its log and a line for each stage that began, its end after the log of its moment", async (t) => {
  const r = await rig(t);
  const made = await fill(r);
  const stageLines = (id: string): string[] => lines(r.drawer("run", id)?.html ?? "").map((one) => one.replace(/^\S+ \S+ /, "")).filter((one) => one.startsWith("stage "));
  // A stage that goes on is a line at now, with how long it has gone on; a job stage says how long it waited, and an operator stage has nothing to wait.
  assert.deepEqual(stageLines(made.runs.running.id), ["stage draft: running, 1 attempt(s), 0 ms so far"]);
  assert.deepEqual(stageLines(made.runs.waiting.id), ["stage draft: done, 1 attempt(s), waited 5 s", "stage release: waiting, 1 attempt(s), 0 ms so far"]);
  assert.deepEqual(stageLines(made.runs.done.id), ["stage draft: done, 1 attempt(s), waited 0 ms", "stage release: done, 1 attempt(s)"]);
  assert.deepEqual(stageLines(made.runs.failed.id), ["stage draft: failed, 3 attempt(s), waited 0 ms"]);
  // The whole of a run that ended: its line of the log first, its stages in their order, each after the log of its moment.
  const done = lines(r.drawer("run", made.runs.done.id)?.html ?? "");
  assert.match(done[0] ?? "", /^2026-01-15 09:00Z run\.queued run r-3 queued \(operator\): brief r-3$/);
  const lastLog = done.findIndex((one) => one.includes("job.done "));
  const firstStage = done.findIndex((one) => one.includes(" stage "));
  assert.ok(lastLog > 0 && firstStage > lastLog, `the log, then the stages: ${done.join(" | ")}`);
  for (const run of Object.values(made.runs)) {
    const found = r.drawer("run", run.id);
    assert.ok(found !== undefined);
    assert.deepEqual(unsaid(found.html), [], run.id);
    assert.deepEqual(forbidden(found.html), [], run.id);
    assert.deepEqual(asks(under(found.html, "The timeline")).post, [], "the timeline asks the page for nothing");
  }
  // A run that nobody wrote a line for: the timeline says that nothing is in the log yet.
  execute(r.ctx.ledger, "INSERT INTO runs (id, pipeline, status, origin, createdAt) VALUES ('r-quiet', 'brief', 'queued', 'operator', ?)", [iso(r.world.clock.now())]);
  assert.equal(text(under(r.drawer("run", "r-quiet")?.html ?? "", "The timeline")), "Nothing is in the log yet.");
});

test("a refusal of the moment its attempt ended comes first, before the end and the log: the worker reported again at once", async (t) => {
  const r = await rig(t);
  const job = task(r);
  const report = job.writes[0];
  r.world.clock.advance(MINUTE);
  r.queue.lease(job.id, "ann");
  r.world.clock.advance(MINUTE);
  // Refused for a report that is not there, and accepted in the same minute, once it is written.
  await refused(() => r.queue.complete(job.id, report), 409, `${job.id} is not accepted: ${report}: missing`);
  write(r, report);
  assert.equal((await r.queue.complete(job.id, report)).status, "done");
  assert.deepEqual(lines(r.drawer("job", job.id)?.html ?? ""), [
    `${said(0)} job.created ${job.id} queued: writer — Writes the report (operator) ${job.id}`,
    `${said(1)} job.leased ${job.id} leased by ann (attempt 1) ${job.id}`,
    `${said(2)} report refused: ${job.id} is not accepted: ${report}: missing`,
    `${said(2)} attempt 1 with ann: accepted, 1 min 0 s`,
    `${said(2)} job.done ${job.id} done: writer — Writes the report ${job.id}`,
  ]);
});

test("a timeline holds the newest thousand lines of the log, and the first of them says so where more went before; a log of exactly a thousand lines says nothing", async (t) => {
  const r = await rig(t);
  const job = task(r);
  // A log longer than a timeline holds: its first line goes, for the newest are kept.
  long(r, job.id);
  const drawn = lines(r.drawer("job", job.id)?.html ?? "");
  assert.equal(drawn.length, 1000);
  assert.match(drawn[0] ?? "", /^2026-01-15 09:00Z job\.created .+ \(the newest 1000 lines of the log are shown\)$/);
  assert.equal(drawn.at(-1), `${said(0)} job.created ${job.id} line 1000 ${job.id}`);
  // A log of exactly what a timeline holds: nothing went before its first line, and nothing is said of it.
  const edge = task(r);
  long(r, edge.id, 999);
  const exact = lines(r.drawer("job", edge.id)?.html ?? "");
  assert.deepEqual([exact.length, exact.some((one) => one.includes("are shown"))], [1000, false]);
});

/** Writes events of a job by hand, as an engine that logs a great deal would. */
function long(r: Rig, jobId: string, count = 1000): void {
  for (let n = 1; n <= count; n += 1) execute(r.ctx.ledger, "INSERT INTO events (at, kind, message, jobId) VALUES (?, 'job.created', ?, ?)", [iso(r.world.clock.now()), `${jobId} line ${n}`, jobId]);
}
