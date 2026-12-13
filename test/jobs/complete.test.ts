// The door every report goes through (§6.2.8): nothing is accepted before code has looked at it. The file
// must be one the job names; every file the job was to write must be there, not empty and not too
// large; what the role's validator says must be right. A refusal names what to fix and costs no
// attempt. The acceptance is one transaction with what the accept steps queue.
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { iso, query, Refusal } from "../../src/core/index.ts";
import { createValidatorRegistry, DEFAULT_QUEUE_LIMITS } from "../../src/jobs/index.ts";
import type { AcceptInput, ValidateInput, Validator } from "../../src/jobs/index.ts";
import { refusal, rejection } from "../core/helpers/check.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";

const TAKE = 'take it first with "foreman tick next --as <your worker name>"';

/** A file under the root of the world. */
function fileOf(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

test("16. complete with a file the job does not name: the refusal lists the files", async (t) => {
  const r = rig(t);
  const job = r.task({
    writes: [
      { path: "company/reports/writer/j-1.md", shape: "A report" },
      { path: "company/runs/notes.json", shape: "The notes" },
    ],
  });
  r.queue.leaseNext({ worker: "ann" });
  const notNamed = (shown: string): string =>
    `${job.id} is not accepted: "${shown}" is not a file the job names. Write ${job.writes.join(", ")}, and report one of them`;
  await refused(() => r.queue.complete(job.id, "company/other.md"), 409, notNamed("company/other.md"));
  await refused(() => r.queue.complete(job.id, ""), 409, notNamed(""));
  // A path outside the root, given absolute, is refused the same way: it is no file the job names.
  const outside = join(r.world.root, "..", "elsewhere", "report.md");
  await refused(() => r.queue.complete(job.id, outside), 409, notNamed(outside));
  const held = r.queue.get(job.id);
  assert.deepEqual([held?.status, held?.attempts, held?.leasedBy, held?.result], ["leased", 1, "ann", null], "the attempt goes on");
  assert.equal(r.messages().length, 2, "a refusal writes no event");

  // The file the job names is found however it is spelled: absolute, or by a way that goes up and down.
  const spellings = [fileOf(r.world.root, "company/reports/writer/j-2.md"), "company/reports/writer/../../reports/writer/j-2.md"];
  for (const spelling of spellings) {
    const other = r.task();
    r.queue.leaseNext({ worker: "ann" });
    r.write(other);
    const done = await r.queue.complete(other.id, spelling.replace("j-2", other.id));
    assert.deepEqual([done.status, done.result?.file], ["done", r.report(other)], `accepted through ${spelling}`);
  }
});

test("17. complete with a named file missing, empty, and too large: the three lines of §6.2.8", async (t) => {
  // 1024 bytes is the least a company may allow a written file.
  const r = rig(t, { world: { company: { limits: { reportBytes: 1024 } } } });
  const at = "company/reports/writer";
  const writes = ["missing.md", "empty.md", "large.md", "fine.md"].map((name) => ({ path: `${at}/${name}`, shape: "A report" }));
  const job = r.task({ writes });
  r.queue.leaseNext({ worker: "ann" });
  r.world.write(`${at}/empty.md`, " \n\t\n");
  r.world.write(`${at}/large.md`, "x".repeat(1025));
  r.world.write(`${at}/fine.md`, "x".repeat(1024));
  // Every file the job was to write is looked at, not the one reported alone.
  await refused(
    () => r.queue.complete(job.id, writes[3].path),
    409,
    `${job.id} is not accepted: ${at}/missing.md: missing; ${at}/empty.md: empty; ${at}/large.md: is 1025 bytes; the most a written file may be is 1024`,
  );
  assert.equal(r.queue.get(job.id)?.status, "leased", "a refusal costs no attempt");

  // A folder where a file should be, and a file with nothing in it, are no report either.
  r.world.write(`${at}/empty.md`, "");
  r.world.write(`${at}/large.md`, "x".repeat(1024));
  mkdirSync(fileOf(r.world.root, `${at}/missing.md`), { recursive: true });
  await refused(() => r.queue.complete(job.id, writes[3].path), 409, `${job.id} is not accepted: ${at}/missing.md: missing; ${at}/empty.md: empty`);

  // The worker rights what the message names, and reports again: the file it names is the one accepted.
  rmSync(fileOf(r.world.root, `${at}/missing.md`), { recursive: true, force: true });
  r.world.write(`${at}/missing.md`, "There, at last.\n");
  r.world.write(`${at}/empty.md`, "Not empty now.\n");
  const done = await r.queue.complete(job.id, writes[3].path);
  assert.deepEqual([done.status, done.result], ["done", { file: writes[3].path, bytes: 1024, todos: [] }]);
});

test("18. a validator with problems: one refusal with all of them; the job stays leased; the worker fixes the file, reports again, and it is accepted", async (t) => {
  const validators = createValidatorRegistry();
  const seen: ValidateInput[] = [];
  validators.set("writer", (input) => {
    seen.push(input);
    const report = input.files[0];
    return report.text.includes("## Findings") ? [] : [`${report.path}: it has no "## Findings" heading`, `${report.path}: it names no source`];
  });
  const r = rig(t, { queue: { validators } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job, "A report.\n");
  const report = r.report(job);
  await refused(() => r.queue.complete(job.id, report), 409, `${job.id} is not accepted: ${report}: it has no "## Findings" heading; ${report}: it names no source`);
  const held = r.queue.get(job.id);
  assert.deepEqual([held?.status, held?.attempts, held?.leasedBy, held?.error, held?.result], ["leased", 1, "ann", null, null], "a refusal costs no attempt and leaves the lease");
  assert.deepEqual(r.attempts().map((one) => one.outcome), ["running"]);
  // The validator is given what it was promised: the job, the context, and every file read, the report first.
  assert.deepEqual(
    seen.map((one) => [one.job.id, one.ctx === r.world.ctx, one.files.map((file) => [file.path, file.text])]),
    [[job.id, true, [[report, "A report.\n"]]]],
  );
  assert.equal(r.messages().length, 2, "a refusal writes no event");

  r.write(job, "A report.\n\n## Findings\n\n- One, with its source.\n");
  const done = await r.queue.complete(job.id, report);
  assert.deepEqual([done.status, seen.length], ["done", 2]);
});

test("19. an accepted job: done, its result, its attempt done with the time it took, and the event job.done", async (t) => {
  const r = rig(t);
  const job = r.task({
    writes: [
      { path: "company/reports/writer/j-1.md", shape: "A report" },
      { path: "company/runs/notes.json", shape: "The notes" },
    ],
  });
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(7 * MINUTE);
  const text = "A report, with a mark: ✓.\n";
  r.world.write("company/runs/notes.json", "{}");
  r.write(job, text);
  const done = await r.queue.complete(job.id, r.report(job));
  assert.deepEqual(done, {
    ...job,
    status: "done",
    attempts: 1,
    leaseUntil: null,
    leasedBy: null,
    doneAt: iso(r.t0 + 7 * MINUTE),
    // The accepted file is the one the job names; its weight is in octets, and not in characters.
    result: { file: r.report(job), bytes: Buffer.byteLength(text), todos: [] },
  });
  assert.notEqual(Buffer.byteLength(text), text.length);
  assert.deepEqual(r.attempts(), [
    { jobId: job.id, attempt: 1, worker: "ann", startedAt: iso(r.t0), endedAt: iso(r.t0 + 7 * MINUTE), wallMs: 7 * MINUTE, outcome: "done", reported: null, error: null, refusals: null },
  ]);
  assert.deepEqual(r.kinds(), ["job.created", "job.leased", "job.done"]);
  assert.equal(r.messages().at(-1), `${job.id} done: writer — Job 1`);
  assert.equal(r.messages().at(-1)?.includes("for the operator"), false, "nothing was opened for the operator");

  // What is accepted is accepted once.
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is done, not leased: ${TAKE}`);
});

test("20. an accept step that throws Refusal: the job is still leased, its attempt still running, and nothing the step wrote is there", async (t) => {
  const r = rig(t, {
    queue: {
      acceptSteps: [
        (input) => {
          input.openTodo({ title: "A to-do the step opened", origin: "report", parentId: input.job.id });
        },
        () => {
          throw new Refusal(409, 'section "Follow-ups": the line names no role');
        },
      ],
    },
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  const before = r.messages();
  const error = await rejection(() => r.queue.complete(job.id, r.report(job)), "refused", 'section "Follow-ups": the line names no role');
  assert.ok(error instanceof Refusal, "its class is kept");
  assert.equal(error.status, 409, "and its status");
  const held = r.queue.get(job.id);
  assert.deepEqual([held?.status, held?.attempts, held?.leasedBy, held?.leaseUntil, held?.result, held?.doneAt], ["leased", 1, "ann", iso(r.t0 + 30 * MINUTE), null, null]);
  assert.deepEqual(r.attempts().map((one) => [one.outcome, one.endedAt, one.wallMs]), [["running", null, null]]);
  assert.deepEqual(r.messages(), before, "no event of the acceptance, and none of what the first step opened");
  assert.deepEqual(query(r.world.ctx.ledger, "SELECT id FROM jobs"), [{ id: job.id }], "the to-do of the first step is undone with the report");
  assert.equal(r.queue.list({ kind: "todo" }).length, 0);
});

test("21. the lease runs out while the validators run (the validator advances the clock and calls expire): the refusal of §6.2.8, step 6", async (t) => {
  const validators = createValidatorRegistry();
  const r = rig(t, { queue: { validators } });
  validators.set("writer", () => {
    r.world.clock.advance(31 * MINUTE);
    r.queue.expire();
    return [];
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is queued: its lease ran out while the report was checked`);
  const now = r.world.clock.now();
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.availableAt, r.queue.get(job.id)?.result], ["queued", 1, iso(now + MINUTE), null]);

  // The same when nobody else looks: the acceptance ends the lease that ran out meanwhile, and what it wrote stays.
  const late = createValidatorRegistry();
  const s = rig(t, { queue: { validators: late } });
  late.set("writer", () => {
    s.world.clock.advance(31 * MINUTE);
    return [];
  });
  const other = s.task();
  s.queue.leaseNext({ worker: "ann" });
  s.write(other);
  await refused(() => s.queue.complete(other.id, s.report(other)), 409, `${other.id} is queued: its lease ran out while the report was checked`);
  assert.deepEqual([s.queue.get(other.id)?.status, s.queue.get(other.id)?.attempts, s.attempts()[0]?.outcome], ["queued", 1, "lease-expired"]);

  // On the last attempt, the job fails there.
  const last = createValidatorRegistry();
  const u = rig(t, { queue: { validators: last, limits: () => ({ ...DEFAULT_QUEUE_LIMITS, attempts: 1 }) } });
  last.set("writer", () => {
    u.world.clock.advance(31 * MINUTE);
    return [];
  });
  const final = u.task();
  u.queue.leaseNext({ worker: "ann" });
  u.write(final);
  await refused(() => u.queue.complete(final.id, u.report(final)), 409, `${final.id} is failed: its lease ran out while the report was checked`);
  assert.deepEqual([u.queue.get(final.id)?.status, u.queue.get(final.id)?.attempts], ["failed", 1]);
});

test("a report that is late while another worker has taken the job again is refused: that worker's lease and attempt are left as they are", async (t) => {
  const validators = createValidatorRegistry();
  const r = rig(t, { queue: { validators } });
  let late = false;
  validators.set("writer", () => {
    if (!late) return [];
    // While the report is checked: the lease runs out, the backoff passes, and another worker takes the job.
    r.world.clock.advance(31 * MINUTE);
    r.queue.expire();
    r.world.clock.advance(MINUTE);
    r.queue.leaseNext({ worker: "ben" });
    return [];
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  late = true;
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is leased: its lease ran out while the report was checked`);
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.leasedBy, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.leaseUntil, r.queue.get(job.id)?.result], ["leased", "ben", 2, iso(r.t0 + 62 * MINUTE), null]);
  assert.deepEqual(
    r.attempts().map((one) => [one.attempt, one.worker, one.outcome]),
    [[1, "ann", "lease-expired"], [2, "ben", "running"]],
    "the late report ended nobody's attempt",
  );

  // The worker that holds the job reports, and is accepted.
  late = false;
  assert.equal((await r.queue.complete(job.id, r.report(job))).status, "done");
  assert.deepEqual(
    r.attempts().map((one) => [one.worker, one.outcome]),
    [["ann", "lease-expired"], ["ben", "done"]],
  );
});

test("23. complete and fail on a to-do: the refusal that names job done", async (t) => {
  const r = rig(t);
  const todo = r.todo();
  const why = `${todo.id} is a to-do: it is ended with "foreman job done ${todo.id}"`;
  await refused(() => r.queue.complete(todo.id, "company/reports/writer/j-1.md"), 409, why);
  refusal(() => r.queue.fail(todo.id, "cannot"), 409, why);
  r.queue.finishTodo(todo.id);
  await refused(() => r.queue.complete(todo.id, "company/reports/writer/j-1.md"), 409, why);
  assert.deepEqual(r.attempts(), [], "a to-do has no attempt");

  // The command is the company's.
  const s = rig(t, { world: { company: { cli: "fman" } } });
  const other = s.todo();
  await refused(() => s.queue.complete(other.id, "x"), 409, `${other.id} is a to-do: it is ended with "fman job done ${other.id}"`);
});

test("what the accept steps open is in result.todos and in the event, and stands with the job", async (t) => {
  const given: AcceptInput[] = [];
  const r = rig(t, {
    queue: {
      acceptSteps: [
        (input) => {
          const todo = input.openTodo({ title: "Sign the contract", origin: "report", parentId: input.job.id, note: "asked for by the writer job" });
          input.result.todos.push(todo.id);
        },
        (input) => {
          // A copy, list and all: the result is the queue's, and it grows after this step.
          given.push({ ...input, files: [...input.files], result: { ...input.result, todos: [...input.result.todos] } });
          input.result.todos.push(input.openTodo({ title: "Call the bank", origin: "report", parentId: input.job.id }).id);
        },
      ],
    },
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job, "The report.\n");
  const done = await r.queue.complete(job.id, r.report(job));
  assert.deepEqual(done.result?.todos, ["j-2", "j-3"]);
  assert.equal(r.messages().at(-1), `${job.id} done: writer — Job 1; 2 for the operator: j-2, j-3`);
  // The steps run inside the transaction, after the job is accepted: they are given it as it stands, and what was read.
  assert.deepEqual(given[0]?.job.status, "done");
  assert.deepEqual(given[0]?.result, { file: r.report(job), bytes: Buffer.byteLength("The report.\n"), todos: ["j-2"] });
  assert.deepEqual(given[0]?.files, [{ path: r.report(job), text: "The report.\n" }]);
  assert.deepEqual(
    r.queue.list({ kind: "todo" }).map((one) => [one.id, one.title, one.status, one.parentId, one.note, one.origin]),
    [
      ["j-2", "Sign the contract", "open", job.id, "asked for by the writer job", "report"],
      ["j-3", "Call the bank", "open", job.id, null, "report"],
    ],
  );
});

test("the built-in check comes first: a validator is not asked while a file is missing, and a role without a validator is accepted on that check alone", async (t) => {
  const validators = createValidatorRegistry();
  const asked: string[] = [];
  validators.set("writer", (input) => {
    asked.push(input.job.id);
    return [];
  });
  validators.set("editor", () => {
    asked.push("editor");
    return [];
  });
  const r = rig(t, { queue: { validators } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  await refused(() => r.queue.complete(job.id, r.report(job)), 409, `${job.id} is not accepted: ${r.report(job)}: missing`);
  assert.deepEqual(asked, [], "the validator was not asked: it is promised files that are there");
  r.write(job);
  assert.equal((await r.queue.complete(job.id, r.report(job))).status, "done");
  assert.deepEqual(asked, [job.id]);

  // Another role's validator is never run for this job, and a role nobody validates is accepted all the same.
  const other = r.task({ role: "librarian" });
  r.queue.leaseNext({ worker: "ann" });
  r.write(other);
  assert.equal((await r.queue.complete(other.id, r.report(other))).status, "done");
  assert.deepEqual(asked, [job.id]);
  assert.deepEqual(validators.roles(), ["writer", "editor"]);
});

test("a validator that throws, or that gives no list, gets its error out as it is: the job stays leased and nothing is accepted", async (t) => {
  const broken = createValidatorRegistry();
  broken.set("writer", () => {
    throw new Error("the validator could not read its own table");
  });
  const r = rig(t, { queue: { validators: broken } });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  await assert.rejects(r.queue.complete(job.id, r.report(job)), /the validator could not read its own table/);
  assert.deepEqual([r.queue.get(job.id)?.status, r.attempts()[0]?.outcome], ["leased", "running"]);
  assert.equal(r.messages().length, 2);

  // One that gives no list of problems gave nothing the kernel can read: it is said so, and nothing is accepted.
  const careless = createValidatorRegistry();
  careless.set("writer", (() => "one problem, as a text") as unknown as Validator);
  const s = rig(t, { queue: { validators: careless } });
  const other = s.task();
  s.queue.leaseNext({ worker: "ann" });
  s.write(other);
  await assert.rejects(s.queue.complete(other.id, s.report(other)), /^TypeError: the validator of the role "writer" gave string, and not the list of its problems$/);
  assert.deepEqual([s.queue.get(other.id)?.status, s.attempts()[0]?.outcome], ["leased", "running"]);
});
