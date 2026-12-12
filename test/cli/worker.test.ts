// The worker's commands (§6.13, §6.14, §6.18): a job is taken by a name, reported through the one door
// every report goes through, and the loop tells a session when to stop. Nothing is accepted before
// code has looked at it, and what is refused names what to fix (§6.2.8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute } from "../../src/core/index.ts";
import type { Job, JobHandout } from "../../src/jobs/index.ts";
import { createWorkerSteps, DEFAULT_AUTOMATION_PROMPT } from "../../src/transports/index.ts";
import { about, jobOf, MINUTE, rig } from "./helpers/rig.ts";

const REPORT = "# Report\n\nThe work is done.\n";
const NAMELESS = "worker needs --as <your worker name>: every job is leased to a name";

/** The job as a worker is handed it, from the job the queue keeps: whole, without its result. */
function handed(job: Job): JobHandout {
  const { result: _result, ...given } = job;
  return given;
}

test("5. tick next --as ann leases a job and prints it with its prompt; a second call gives none; without --as: the refusal", async (t) => {
  const r = rig(t);
  const task = r.task("writer", "Summarise the notes.");
  const first = await r.run("tick", "next", "--as", "ann");
  assert.equal(first.code, 0);
  const job = jobOf(first.line);
  assert.equal(job.id, task.id);
  assert.equal(job.leasedBy, "ann");
  assert.equal(job.status, "leased");
  // Whole, with its prompt: a worker needs nothing else to do the work and to report (§6.6.1).
  assert.match(job.prompt ?? "", /Summarise the notes\./);
  assert.equal(job.result, undefined, "a job is handed out without its result");
  assert.deepEqual({ ...job, result: null }, r.queue.get(task.id));
  about(job.leaseUntil, Date.now(), 30 * MINUTE);
  assert.equal(job.attempts, 1);

  assert.deepEqual(await r.run("tick", "next", "--as", "ann"), { argv: ["tick", "next", "--as", "ann"], code: 0, raw: '{"ok":true,"none":true}', line: { ok: true, none: true }, err: [] });

  const nameless = await r.run("tick", "next");
  assert.equal(nameless.code, 1);
  assert.deepEqual(nameless.line, { ok: false, command: "tick next", error: NAMELESS });
  assert.equal(r.queue.get(task.id)?.status, "leased", "a call without a name leases nothing and ends nothing");
});

test("5b. --role and --kind narrow what a call takes, as they narrow the lease for every worker (§6.2.4)", async (t) => {
  const r = rig(t);
  const note = r.task("editor", "Edit the draft.");
  const tick = r.tick();
  const only = await r.run("tick", "next", "--as", "ann", "--role", "editor");
  assert.equal(jobOf(only.line).id, note.id);
  const kind = await r.run("tick", "next", "--as", "ben", "--kind", "task");
  assert.deepEqual(kind.line, { ok: true, none: true }, "the tick is not a task");
  const taken = await r.run("tick", "next", "--as", "ben", "--kind", "tick");
  assert.equal(jobOf(taken.line).id, tick.id);
});

test("5c. tick next --count n prints jobs and count — one job asked for is a batch of one, not the line of a lease without --count; above queue.batchMax it is the error line; tick done is as it was", async (t) => {
  const r = rig(t);
  const tasks = ["first", "second", "third", "fourth"].map((note) => r.task("writer", `Write the ${note} note.`));
  const batch = await r.run("tick", "next", "--as", "ann", "--count", "2");
  assert.equal(batch.code, 0);
  assert.deepEqual([Object.keys(batch.line), batch.line.count], [["ok", "jobs", "count"], 2]);
  const jobs = batch.line.jobs as JobHandout[];
  // Each whole, with its prompt and without its result: what one job is handed out with.
  assert.deepEqual(
    jobs.map((job) => [job.id, job.leasedBy, job.status]),
    [
      [tasks[0]?.id, "ann", "leased"],
      [tasks[1]?.id, "ann", "leased"],
    ],
  );
  assert.ok(jobs.every((job) => !("result" in job)), "and without its result");
  assert.match(jobs[0]?.prompt ?? "", /Write the first note\./);
  assert.deepEqual(jobs.map((job) => ({ ...job, result: null })), tasks.slice(0, 2).map((job) => r.queue.get(job.id)));
  assert.equal(r.queue.get(tasks[2]?.id ?? "")?.status, "queued", "and no more than were asked for");

  // The limit is the setting, and the line names it. The refused call leased nothing.
  const tooMany = await r.run("tick", "next", "--as", "ben", "--count", "5");
  assert.equal(tooMany.code, 1);
  assert.deepEqual(tooMany.line, { ok: false, command: "tick next", error: "one call leases 1 to 4 jobs (queue.batchMax): this one asked for 5" });
  assert.equal(r.queue.get(tasks[2]?.id ?? "")?.status, "queued");
  const zero = await r.run("tick", "next", "--as", "ben", "--count", "0");
  assert.deepEqual(zero.line, { ok: false, command: "tick next", error: '--count must be a whole number from 1 up (got "0")' });

  // One asked for and one taken is a batch of one: the same shape, and never `{ ok, job }` or `{ ok, none }` (§6.13).
  const single = await r.run("tick", "next", "--as", "cy", "--count", "1");
  assert.deepEqual([single.code, single.raw === JSON.stringify(single.line), Object.keys(single.line), single.line.count, (single.line.jobs as JobHandout[]).map((job) => [job.id, job.leasedBy])], [0, true, ["ok", "jobs", "count"], 1, [[tasks[2]?.id, "cy"]]]);
  // Fewer ready than asked for: what there is.
  const rest = await r.run("tick", "next", "--as", "ben", "--count", "2");
  assert.deepEqual([rest.line.count, (rest.line.jobs as JobHandout[]).map((job) => [job.id, job.leasedBy])], [1, [[tasks[3]?.id, "ben"]]]);
  // None ready: an empty list and a count of 0, and not `none`.
  const empty = await r.run("tick", "next", "--as", "dan", "--count", "3");
  assert.deepEqual([empty.code, empty.raw, empty.line, empty.err], [0, '{"ok":true,"jobs":[],"count":0}', { ok: true, jobs: [], count: 0 }, []]);

  // The report is the same for a job of a batch: one tick done for each, and the others stay where they are.
  for (const task of tasks) r.write(task.writes[0], REPORT);
  const first = await r.run("tick", "done", tasks[0]?.id ?? "", "--ok", tasks[0]?.writes[0]);
  assert.equal(first.code, 0);
  assert.equal(jobOf(first.line).status, "done");
  assert.deepEqual(tasks.map((task) => r.queue.get(task.id)?.status), ["done", "leased", "leased", "leased"]);
});

test("6. tick done --ok on a report that is not accepted exits 1 with the refusal; after the fix exits 0", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  const id = task.id;
  const file = task.writes[0];

  const missing = await r.run("tick", "done", id, "--ok", file);
  assert.equal(missing.code, 1);
  assert.deepEqual(missing.line, { ok: false, command: "tick done", error: `${id} is not accepted: ${file}: missing` });

  r.write("company/notes.md", "Something, but not a report.");
  const other = await r.run("tick", "done", id, "--ok", "company/notes.md");
  assert.equal(other.line.error, `${id} is not accepted: "company/notes.md" is not a file the job names. Write ${file}, and report one of them`);

  r.write(file, " \n");
  const empty = await r.run("tick", "done", id, "--ok", file);
  assert.equal(empty.line.error, `${id} is not accepted: ${file}: empty`);
  assert.equal(r.queue.get(id)?.status, "leased", "the job stays with the worker: the attempt goes on");

  r.write(file, REPORT);
  const done = await r.run("tick", "done", id, "--ok", file);
  assert.equal(done.code, 0);
  const job = jobOf(done.line);
  assert.equal(job.status, "done");
  assert.deepEqual(job.result, { file, bytes: Buffer.byteLength(REPORT), todos: [] });
  assert.deepEqual(job, r.queue.get(id));
  // The same report again is refused: the job is no longer leased.
  const again = await r.run("tick", "done", id, "--ok", file);
  assert.equal(again.line.error, `${id} is done, not leased: take it first with "foreman tick next --as <your worker name>"`);
});

test("6b. an absolute path is made relative to the root, and a to-do is ended by another command (§6.2.8, §6.2.13)", async (t) => {
  const r = rig(t);
  const task = r.task();
  const todo = r.todo();
  r.write(task.writes[0], REPORT);
  const loose = await r.run("tick", "done", task.id, "--ok", r.file(task.writes[0]));
  assert.equal(loose.line.error, `${task.id} is queued, not leased: take it first with "foreman tick next --as <your worker name>"`);
  await r.run("tick", "next", "--as", "ann");
  const done = await r.run("tick", "done", task.id, "--ok", r.file(task.writes[0]));
  assert.equal((jobOf(done.line).result as { file: string }).file, task.writes[0]);
  const notMine = await r.run("tick", "done", todo.id, "--ok", "company/notes.md");
  assert.equal(notMine.line.error, `${todo.id} is a to-do: it is ended with "foreman job done ${todo.id}"`);
  const nobody = await r.run("tick", "done", "j-nope", "--ok", "company/notes.md");
  assert.equal(nobody.line.error, "no job j-nope");
});

test("6c. a report that asks for the operator opens a to-do from the command line, as it does in a server (§6.7)", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], "# Report\n\n## Findings\n\nAll is written.\n\n- **Needs the operator: choose the colour**\n- Needs the operator: choose the colour\nNeeds the operator: say who signs\n");
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(done.code, 0);
  const result = jobOf(done.line).result as { todos: string[] };
  assert.equal(result.todos.length, 2, "one a line that asks, and the same title twice is one");
  const opened = result.todos.map((id) => r.queue.get(id) as Job);
  assert.deepEqual(
    opened.map((one) => [one.kind, one.status, one.origin, one.parentId, one.title]),
    [
      ["todo", "open", "report", task.id, "choose the colour"],
      ["todo", "open", "report", task.id, "say who signs"],
    ],
  );
});

test("6d. a file changed beside a job's report while the job is held, which the job does not name: tick done is the error line and names it, the job keeps its attempt, and with worker.checkWrites off the report goes through (§6.2.8)", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  r.write(task.writes[0], REPORT);
  r.write("company/reports/writer/notes.md", "A note the prompt did not ask for.\n");
  const refused = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.line, {
    ok: false,
    command: "tick done",
    error: `${task.id} is not accepted: changed while the job was held, outside the files it names: company/reports/writer/notes.md. Put them back as they were, or take away what is new, then report again`,
  });
  assert.deepEqual([r.queue.get(task.id)?.status, r.queue.get(task.id)?.attempts], ["leased", 1], "the job keeps its attempt");

  // The setting is on the page and on the command line alike (§6.23): off, the same report is accepted.
  assert.equal((await r.run("settings")).code, 0);
  const off = await r.run("settings", "set", "worker", '{"checkWrites":false}');
  assert.equal(off.code, 0);
  assert.equal((off.line.settings as { worker: { checkWrites: boolean } }).worker.checkWrites, false);
  const done = await r.run("tick", "done", task.id, "--ok", task.writes[0]);
  assert.deepEqual([done.code, jobOf(done.line).status], [0, "done"]);
});

test("7. tick done --fail puts the job back with a backoff; the third failed attempt fails the job (§6.2.6)", async (t) => {
  const r = rig(t);
  const task = r.task();
  await r.run("tick", "next", "--as", "ann");
  const waits = [1, 5];

  for (const attempt of [0, 1, 2]) {
    const before = Date.now();
    const failed = await r.run("tick", "done", task.id, "--fail", "could not reach the folder");
    assert.equal(failed.code, 0, failed.raw);
    const job = jobOf(failed.line);
    assert.equal(job.attempts, attempt + 1);
    assert.equal(job.error, `after ${attempt + 1} ${attempt === 0 ? "attempt" : "attempts"}: could not reach the folder`);
    if (attempt < 2) {
      assert.equal(job.status, "queued");
      about(job.availableAt, before, waits[attempt] * MINUTE);
      assert.equal(job.leasedBy, null);
      // Nothing is ready before the backoff is over.
      assert.deepEqual((await r.run("tick", "next", "--as", "ben")).line, { ok: true, none: true });
      // The backoff is over: the row says so, as the clock would have.
      execute(r.world.ctx.ledger, "UPDATE jobs SET availableAt = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), task.id]);
      assert.equal(jobOf((await r.run("tick", "next", "--as", `ann${attempt + 2}`)).line).id, task.id);
    } else {
      assert.equal(job.status, "failed", "out of attempts: never leased again by itself");
      assert.ok(job.doneAt !== null);
      assert.deepEqual((await r.run("tick", "next", "--as", "ben")).line, { ok: true, none: true });
    }
  }
  assert.deepEqual(r.queue.list({ status: "failed" }).map((one) => one.id), [task.id]);
  const reasonless = await r.run("tick", "done", task.id, "--fail", " ");
  assert.equal(reasonless.line.error, "the reason must be a non-empty text");
});

test("8. worker is one step of the loop, worker stop sets the flag, automation print gives the procedure (§6.13, §6.14)", async (t) => {
  const r = rig(t);
  const [first, second, third, fourth] = [r.task(), r.task(), r.task(), r.task()];
  const nameless = await r.run("worker");
  assert.equal(nameless.code, 1);
  assert.equal(nameless.line.error, NAMELESS);

  const step = await r.run("worker", "--as", "ann");
  assert.deepEqual(step.line, { ok: true, stop: false, job: handed(r.queue.get(first.id) as Job) });

  // The job the name holds is handed out again, with no new lease and no new attempt: a session that was restarted finishes it.
  const again = await r.run("worker", "--as", "ann");
  assert.equal(jobOf(again.line).id, first.id);
  assert.equal(r.queue.get(first.id)?.attempts, 1);
  r.write(first.writes[0], REPORT);
  assert.equal((await r.run("tick", "done", first.id, "--ok", first.writes[0])).code, 0);
  const next = await r.run("worker", "--as", "ann");
  assert.equal(jobOf(next.line).id, second.id);

  // A budget bounds a sitting: once it is spent the next step is told to stop, and the one after opens a fresh sitting.
  assert.equal(jobOf((await r.run("worker", "--as", "ben", "--max-jobs", "1")).line).id, third.id);
  r.write(third.writes[0], REPORT);
  assert.equal((await r.run("tick", "done", third.id, "--ok", third.writes[0])).code, 0);
  assert.deepEqual((await r.run("worker", "--as", "ben")).line, { ok: true, stop: true, reason: "sitting-limit" });
  const fresh = await r.run("worker", "--as", "ben");
  assert.equal(jobOf(fresh.line).id, fourth.id, "a fresh sitting, with the budgets of this call");

  // A stop is said once and spent with it; the job the name holds is not stopped (§6.2.9).
  assert.deepEqual((await r.run("worker", "stop", "--as", "ben")).line, { ok: true, stopped: ["ben"] });
  assert.deepEqual((await r.run("worker", "--as", "ben")).line, { ok: true, stop: true, reason: "stopped-by-operator" });
  assert.equal(jobOf((await r.run("worker", "--as", "ben")).line).id, fourth.id);
  // Every worker the ledger knows, and nobody else.
  assert.deepEqual((await r.run("worker", "stop")).line, { ok: true, stopped: ["ann", "ben"] });
  const blank = await r.run("worker", "stop", "--as", " ");
  assert.equal(blank.line.error, "worker stop needs a worker's name after --as, or no --as at all to stop every worker");
  for (const [value, error] of [
    ["0", "--max-jobs must be a whole number from 1 to 100 (got 0)"],
    ["x", '--max-jobs must be a whole number (got "x")'],
  ] as const) {
    assert.equal((await r.run("worker", "--as", "cy", "--max-jobs", value)).line.error, error);
  }

  const filled = DEFAULT_AUTOMATION_PROMPT.replace(/\{\{company\}\}/g, "Test desk").replace("{{workerCommand}}", "foreman worker --as ann");
  const print = await r.run("automation", "print", "--as", "ann");
  assert.deepEqual(print.line, { ok: true, prompt: filled });
  const bare = await r.run("automation", "print");
  assert.match(bare.line.prompt as string, /1\. Run: foreman worker --as <your worker name>/);
  // A company file that names the root in its procedure sees it with forward slashes (§2.3).
  const withRoot = rig(t, { world: { files: { "company/config/automation.md": "The company lives in {{root}}; run {{cli}} there." } } });
  assert.equal((await withRoot.run("automation", "print")).line.prompt, `The company lives in ${withRoot.root.split("\\").join("/")}; run foreman there.`);
});

test("8b. the command strings a prompt shows are read from company config, and an automation file with a word nobody fills is refused (§6.5.3, §6.14)", async (t) => {
  const custom = rig(t, { world: { company: { cli: "fm", commands: { worker: "fm worker --as {worker}" } } } });
  const print = await custom.run("automation", "print", "--as", "ann");
  assert.match(print.line.prompt as string, /1\. Run: fm worker --as ann/);
  assert.doesNotMatch(print.line.prompt as string, /foreman worker/);

  const broken = rig(t, { world: { files: { "company/config/automation.md": "Run {{worker}}, then {{magic}}." } } });
  const refused = await broken.run("automation", "print");
  assert.equal(refused.code, 1);
  assert.equal(
    refused.line.error,
    "company/config/automation.md: {{magic}} is not a placeholder: the placeholders are {{worker}}, {{company}}, {{root}}, {{workerCommand}}, {{cli}}",
  );
});

test("25. tick next --as ann notes the visit of ann, with a job or without (§6.13, §6.20)", async (t) => {
  const r = rig(t);
  const workers = createWorkerSteps(r.world.ctx, r.queue);
  assert.deepEqual(workers.list(), []);
  const none = await r.run("tick", "next", "--as", "ann");
  assert.deepEqual(none.line, { ok: true, none: true });
  const [visit] = workers.list();
  assert.equal(visit.name, "ann");
  about(visit.lastVisitAt, Date.now(), 0);
  assert.deepEqual(visit.sitting, null, "`tick next` opens no sitting");
  assert.deepEqual(visit.holding, []);

  const task = r.task();
  const took = await r.run("tick", "next", "--as", "ann");
  assert.equal(jobOf(took.line).id, task.id);
  const [last] = workers.list();
  assert.equal(last.name, "ann");
  assert.ok(Date.parse(last.lastVisitAt ?? "") >= Date.parse(visit.lastVisitAt ?? ""), "the moment of the visit moved, or stood");
  assert.deepEqual(last.sitting, null, "`tick next` opens no sitting");
  assert.deepEqual(last.holding, [task.id]);
});

test("25b. tick next --count notes the visit of the worker, with jobs or without, and opens no sitting (§6.13, §6.20)", async (t) => {
  const r = rig(t);
  const workers = createWorkerSteps(r.world.ctx, r.queue);
  const none = await r.run("tick", "next", "--as", "ann", "--count", "3");
  assert.deepEqual(none.line, { ok: true, jobs: [], count: 0 });
  const [visit] = workers.list();
  assert.deepEqual([visit?.name, visit?.sitting, visit?.holding], ["ann", null, []], "the worker came, and no sitting opened");

  const tasks = [r.task(), r.task()];
  const batch = await r.run("tick", "next", "--as", "ann", "--count", "3");
  assert.equal(batch.line.count, 2);
  const [again] = workers.list();
  assert.deepEqual([again?.name, again?.sitting, again?.holding], ["ann", null, tasks.map((task) => task.id)], "and a batch holds what it leased, with no sitting");
});
