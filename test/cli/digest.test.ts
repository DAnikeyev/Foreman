// `foreman digest` (§6.18): one line for a person or for a director. The Digest card's slice reads the same
// function (§6.15), and a test here says that what the page draws is what the command prints.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso, query } from "../../src/core/index.ts";
import { DIGEST_HOURS, digestOf, MOST_DIGEST, MOST_WAITING } from "../../src/cli/index.ts";
import { MOST_HOURS } from "../../src/usage/index.ts";
import type { Digest } from "../../src/cli/index.ts";
import { KERNEL_MODULES } from "../../src/modules/index.ts";
import { about, MINUTE, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const HOUR = 60 * MINUTE;
const USAGE = { model: "m-1", inputTokens: 12000, cachedTokens: 9000, outputTokens: 800, reasoningTokens: 0, costUsd: 0.04 };

/** The keys of the line of `digest`, in their order: the moment first, then what it names. */
const KEYS = ["ok", "at", "since", "hours", "jobs", "forYou", "failed", "runs", "timers", "timersInAll", "usage"];

/** Every outcome, at zero. */
const NO_OUTCOME = { running: 0, done: 0, failed: 0, "lease-expired": 0, cancelled: 0 };

/** What was reported of nothing: a count nobody gave is null, and never a zero. */
const NO_REPORT = { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null };

/** A moment after the clock's start of the test, as a column keeps it. */
function after(r: Rig, ms: number): string {
  return iso(r.world.clock.now() + ms);
}

/** Says of a job that it failed, at a moment, with an error. */
function failed(r: Rig, id: string, when: string, error: string): void {
  execute(r.world.ctx.ledger, "UPDATE jobs SET status = 'failed', attempts = 3, doneAt = ?, error = ? WHERE id = ?", [when, error, id]);
}

/** A run as the engine leaves it in a status, at the moment of the clock. */
function ended(r: Rig, id: string, status: string, error: string | null): void {
  execute(r.world.ctx.ledger, "UPDATE runs SET status = ?, startedAt = ?, endedAt = ?, error = ? WHERE id = ?", [status, iso(r.world.clock.now()), iso(r.world.clock.now()), error, id]);
}

test("a company where nothing happened: every count is said, at zero, and no list holds anything", async (t) => {
  const r = rig(t);
  const run = await r.run("digest");
  assert.equal(run.code, 0, run.raw);
  assert.deepEqual(Object.keys(run.line), KEYS);
  const line = run.line as unknown as Digest & { ok: boolean };
  assert.equal(line.ok, true);
  assert.equal(line.hours, DIGEST_HOURS, "a day unless said");
  assert.equal(Date.parse(line.since), Date.parse(line.at) - 24 * HOUR);
  about(line.at, Date.now(), 0);
  assert.deepEqual(line.jobs, { queued: {}, leased: {}, parked: {} });
  assert.deepEqual(line.forYou, { todos: [], runs: [], todosInAll: 0, runsInAll: 0 });
  assert.deepEqual(line.failed, { jobs: [], runs: [], jobsInAll: 0, runsInAll: 0 });
  assert.deepEqual(line.runs, { queued: 0, running: 0, waiting: 0, done: 0, failed: 0, rejected: 0, cancelled: 0 });
  assert.deepEqual([line.timers, line.timersInAll], [[], 0]);
  assert.deepEqual(line.usage, {
    measured: { attempts: 0, promptChars: 0, wallMs: 0, byRole: [] },
    reported: { ...NO_REPORT, byRole: [] },
    byOutcome: NO_OUTCOME,
  });
});

test("the jobs that wait, by role: queued for a worker, leased to one, parked by the operator; a role with none is not named", (t) => {
  const r = rig(t);
  r.task("writer");
  r.task("writer");
  r.task("reviewer");
  r.tick();
  const taken = r.task("editor");
  r.queue.lease(taken.id, "ann");
  const parked = r.task("reviewer");
  r.queue.park(parked.id);
  assert.deepEqual(digestOf(r.world.ctx).jobs, {
    // A tick is a job of its role as a task is.
    queued: { writer: 3, reviewer: 1 },
    leased: { editor: 1 },
    parked: { reviewer: 1 },
  });
  // A to-do is nobody's role: it waits under `forYou`, and under no role.
  r.todo({ title: "Read the report" });
  assert.deepEqual(digestOf(r.world.ctx).jobs.queued, { writer: 3, reviewer: 1 });
});

test("what waits for the operator: the to-dos that are open and the runs at a gate, the oldest first, each at its most ten", (t) => {
  const r = rig(t);
  const start = iso(r.world.clock.now());
  const first = r.todo({ title: "Read the report" });
  r.world.clock.advance(MINUTE);
  const gate = r.waiting();
  const gateTodo = String(query(r.world.ctx.ledger, "SELECT waitingFor AS id FROM runs WHERE id = ?", [gate])[0]?.id);
  r.world.clock.advance(MINUTE);
  const second = r.todo({ title: "Answer the mail" });
  assert.deepEqual(digestOf(r.world.ctx).forYou, {
    todos: [
      { id: first.id, title: "Read the report", since: start },
      { id: gateTodo, title: "Approve the release", since: after(r, -MINUTE) },
      { id: second.id, title: "Answer the mail", since: iso(r.world.clock.now()) },
    ],
    runs: [{ id: gate, pipeline: "release", since: after(r, -MINUTE) }],
    todosInAll: 3,
    runsInAll: 1,
  });
  // A to-do that was answered waits no more.
  r.queue.finishTodo(first.id, "Seen");
  assert.deepEqual(digestOf(r.world.ctx).forYou.todos.map((one) => one.id), [gateTodo, second.id]);
  // Past ten, the ten that have waited the longest are shown.
  const later = Array.from({ length: MOST_WAITING }, () => {
    r.world.clock.advance(MINUTE);
    return r.todo({ title: "Later" }).id;
  });
  const cut = digestOf(r.world.ctx).forYou;
  assert.deepEqual([cut.todos.length, cut.todos[0]?.id, cut.todos.at(-1)?.id], [MOST_WAITING, gateTodo, later[MOST_WAITING - 3]]);
  assert.equal(cut.runs.length, 1);
  // The list holds ten; how many there are is said apart.
  assert.deepEqual([cut.todosInAll, cut.runsInAll], [12, 1]);
});

test("what failed in the time named, each with its last error: the newest first, at most twenty each, and how many there are; a failure exactly where the time begins is in it", (t) => {
  const r = rig(t);
  const start = r.world.clock.now();
  // Three hours ago; two hours and a minute; exactly two hours, where a window of two hours begins; and one.
  const oldest = r.task("reviewer");
  failed(r, oldest.id, iso(start - 3 * HOUR), "after 3 attempts: the source was not found");
  const before = r.task();
  failed(r, before.id, iso(start - 2 * HOUR - MINUTE), "after 3 attempts: too early");
  const edge = r.task();
  failed(r, edge.id, iso(start - 2 * HOUR), "after 3 attempts: on the edge");
  const newest = r.task();
  failed(r, newest.id, iso(start - HOUR), "after 3 attempts: the report is empty");
  const run = r.failed();
  execute(r.world.ctx.ledger, "UPDATE runs SET endedAt = ? WHERE id = ?", [iso(start - 2 * HOUR), run]);
  const oldRun = r.failed();
  execute(r.world.ctx.ledger, "UPDATE runs SET endedAt = ? WHERE id = ?", [iso(start - 30 * HOUR), oldRun]);

  assert.deepEqual(digestOf(r.world.ctx, 2).failed, {
    jobs: [
      { id: newest.id, title: newest.title, role: "writer", attempts: 3, at: iso(start - HOUR), error: "after 3 attempts: the report is empty" },
      // The job that failed exactly two hours ago is in a window of two hours; the one a minute before it is not.
      { id: edge.id, title: edge.title, role: "writer", attempts: 3, at: iso(start - 2 * HOUR), error: "after 3 attempts: on the edge" },
    ],
    runs: [{ id: run, pipeline: "brief", status: "failed", at: iso(start - 2 * HOUR), error: "the draft was not written" }],
    jobsInAll: 2,
    runsInAll: 1,
  });
  // A day: the four jobs are in it, the newest first — the one of three hours ago is the oldest; the run of thirty hours ago is not.
  const day = digestOf(r.world.ctx, 24).failed;
  assert.deepEqual([day.jobs.map((one) => one.id), day.runs.map((one) => one.id), day.jobsInAll, day.runsInAll], [[newest.id, edge.id, before.id, oldest.id], [run], 4, 1]);

  // Past twenty, a list holds twenty and says how many there are in all.
  // A minute between them, the first the newest: they are newer than the job of an hour ago.
  for (let at = 0; at < MOST_DIGEST; at += 1) failed(r, r.task().id, iso(start - at * MINUTE), `after 3 attempts: number ${at}`);
  const cut = digestOf(r.world.ctx, 24).failed;
  assert.deepEqual([cut.jobs.length, cut.jobs[0]?.error, cut.jobs.at(-1)?.error, cut.jobsInAll], [MOST_DIGEST, "after 3 attempts: number 0", "after 3 attempts: number 19", 24]);

  // The runs that failed: past twenty, likewise, the newest first.
  for (let at = 0; at < MOST_DIGEST + 5; at += 1) {
    const one = r.failed();
    execute(r.world.ctx.ledger, "UPDATE runs SET endedAt = ? WHERE id = ?", [iso(start - at * MINUTE), one]);
  }
  const cutRuns = digestOf(r.world.ctx, 24).failed;
  assert.deepEqual([cutRuns.runs.length, cutRuns.runs[0]?.at, cutRuns.runs.at(-1)?.at, cutRuns.runsInAll], [MOST_DIGEST, iso(start), iso(start - (MOST_DIGEST - 1) * MINUTE), 26]);
});

test("every run by status, a status with none at zero; and the timers that are due: on, and their moment come", async (t) => {
  const r = rig(t);
  // The kernel's timers are registered as a command registers them.
  await r.run("timer", "list");
  const start = r.world.clock.now();
  const ledger = r.world.ctx.ledger;
  execute(ledger, "UPDATE timers SET enabled = 1, nextRunAt = ? WHERE id = 'routine'", [iso(start - 2 * HOUR)]);
  execute(ledger, "UPDATE timers SET enabled = 1, nextRunAt = ? WHERE id = 'role:writer'", [iso(start + HOUR)]);
  // Off, and its moment come: it is not due, for nothing is to fire it.
  execute(ledger, "UPDATE timers SET enabled = 0, nextRunAt = ? WHERE id = 'role:editor'", [iso(start - HOUR)]);

  ended(r, r.failed(), "running", null);
  r.waiting();
  r.failed();
  ended(r, r.waiting(), "rejected", "the operator said no");
  ended(r, r.failed(), "done", null);
  ended(r, r.failed(), "cancelled", null);
  execute(ledger, "UPDATE runs SET status = 'queued', startedAt = NULL, waitingFor = NULL WHERE id = ?", [r.waiting()]);

  const digest = digestOf(r.world.ctx);
  assert.deepEqual(digest.runs, { queued: 1, running: 1, waiting: 1, done: 1, failed: 1, rejected: 1, cancelled: 1 });
  assert.deepEqual(digest.timers.map((one) => [one.id, one.dueAt]), [["routine", iso(start - 2 * HOUR)]]);
  assert.equal(typeof digest.timers[0]?.title, "string");
  assert.deepEqual([digest.timersInAll, digest.runs.waiting, digest.forYou.runsInAll], [1, 1, 1]);

  // Due exactly now: its moment has come. A run that waits and a to-do that is open are counted in all.
  execute(ledger, "UPDATE timers SET enabled = 1, nextRunAt = ? WHERE id = 'role:editor'", [iso(start)]);
  const now_ = digestOf(r.world.ctx);
  assert.deepEqual(now_.timers.map((one) => [one.id, one.dueAt]), [["routine", iso(start - 2 * HOUR)], ["role:editor", iso(start)]]);
  assert.equal(now_.timersInAll, 2);
  // A minute after now is not yet due.
  execute(ledger, "UPDATE timers SET nextRunAt = ? WHERE id = 'role:editor'", [iso(start + MINUTE)]);
  assert.deepEqual([digestOf(r.world.ctx).timers.length, digestOf(r.world.ctx).timersInAll], [1, 1]);

  // Past twenty, a list holds twenty and says how many there are in all: the most overdue of them are the ones shown.
  for (let n = 0; n < MOST_DIGEST + 5; n += 1) {
    execute(ledger, "INSERT INTO timers (id, title, kind, everyMinutes, enabled, nextRunAt, updatedAt) VALUES (?, ?, 'interval', 60, 1, ?, ?)", [`many:${n}`, `Timer ${n}`, iso(start - (n + 1) * MINUTE), iso(start)]);
  }
  const many = digestOf(r.world.ctx);
  assert.deepEqual([many.timers.length, many.timers[0]?.id, many.timers[1]?.id, many.timers.at(-1)?.id, many.timersInAll], [MOST_DIGEST, "routine", "many:24", "many:6", 26]);
});

test("the usage of the time named: what was measured and what a worker reported, apart, each in all and by role; and how many attempts ended each way", async (t) => {
  const r = rig(t);
  // One attempt, two minutes, reported.
  const said = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(said.writes[0], "# Report\n\nWritten.\n");
  r.world.clock.advance(2 * MINUTE);
  await r.queue.complete(said.id, said.writes[0], USAGE);
  // Four hours later, one that fails and reports nothing.
  r.world.clock.advance(4 * HOUR);
  const quiet = r.task("reviewer");
  r.queue.leaseNext({ worker: "ann" });
  r.queue.fail(quiet.id, "no source");
  const characters = (job: { promptChars: number | null }): number => job.promptChars ?? 0;

  // Two hours back: the second alone, and nothing was reported in it.
  assert.deepEqual(digestOf(r.world.ctx, 2).usage, {
    measured: { attempts: 1, promptChars: characters(quiet), wallMs: 0, byRole: [{ role: "reviewer", attempts: 1, promptChars: characters(quiet), wallMs: 0 }] },
    reported: { ...NO_REPORT, byRole: [] },
    byOutcome: { ...NO_OUTCOME, failed: 1 },
  });
  // Five hours back: both, each kind on its own lines.
  const five = digestOf(r.world.ctx, 5).usage;
  const { byRole, ...inAll } = five.measured;
  assert.deepEqual(inAll, { attempts: 2, promptChars: characters(said) + characters(quiet), wallMs: 2 * MINUTE });
  assert.deepEqual(expectRoles(byRole), {
    writer: { attempts: 1, promptChars: characters(said), wallMs: 2 * MINUTE },
    reviewer: { attempts: 1, promptChars: characters(quiet), wallMs: 0 },
  });
  assert.deepEqual(five.reported, {
    attempts: 1,
    inputTokens: 12000,
    outputTokens: 800,
    cachedTokens: 9000,
    reasoningTokens: 0,
    costUsd: 0.04,
    byRole: [{ role: "writer", attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: 0, costUsd: 0.04 }],
  });
  assert.deepEqual(five.byOutcome, { ...NO_OUTCOME, done: 1, failed: 1 });
});

/** The groups by role as a reader looks them up: the usage area orders them by use, and a digest does not say which comes first. */
function expectRoles<T extends { role: string }>(groups: readonly T[]): Record<string, Omit<T, "role">> {
  return Object.fromEntries(groups.map(({ role, ...rest }) => [role, rest]));
}

test("the clock is read once: everything stands as it stood at that moment, and the usage is summed to it", async (t) => {
  const r = rig(t);
  const said = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(said.writes[0], "# Report\n\nWritten.\n");
  r.world.clock.advance(2 * MINUTE);
  await r.queue.complete(said.id, said.writes[0], USAGE);
  const start = r.world.clock.now();
  // A clock that moves ten hours at every reading: a second reading would be of another moment, and its window of another time.
  let read = 0;
  const moving = { ...r.world.ctx, clock: (): number => start + read++ * 10 * HOUR };
  const digest = digestOf(moving, 2);
  assert.deepEqual([read, digest.at, digest.since, digest.usage.measured.attempts], [1, iso(start), iso(start - 2 * HOUR), 1]);
});

test("--hours: a whole number from 1 to 8784, a day unless given; anything else is the error line", async (t) => {
  const r = rig(t);
  assert.equal((await r.run("digest", "--hours", "5")).line.hours, 5);
  // An hour: the window is the hour before the moment of the digest. The most: a year of days.
  const hour = (await r.run("digest", "--hours", "1")).line as unknown as Digest;
  assert.deepEqual([hour.hours, Date.parse(hour.since), Date.parse(hour.at)], [1, Date.parse(hour.at) - HOUR, Date.parse(hour.at)]);
  assert.equal((await r.run("digest", "--hours", String(MOST_HOURS))).line.hours, MOST_HOURS);
  for (const [argv, error] of [
    [["--hours", "0"], '--hours must be a whole number from 1 to 8784 (got "0")'],
    [["--hours", "x"], '--hours must be a whole number from 1 to 8784 (got "x")'],
    [["--hours", "8785"], '--hours must be a whole number from 1 to 8784 (got "8785")'],
    [["--hours"], "--hours is needed: digest --hours {n}"],
    [["today"], 'unknown argument "today": digest --hours {n}'],
    [["--days", "2"], 'unknown option "--days": digest --hours {n}'],
  ] as const) {
    const run = await r.run("digest", ...argv);
    assert.deepEqual([run.code, run.line], [1, { ok: false, command: "digest", error }], argv.join(" "));
  }
});

test("the Digest card reads what the command prints: its slice is the line of `digest` of a day", async (t) => {
  const r = rig(t);
  r.task("writer");
  r.task("editor");
  r.todo({ title: "Approve the release" });
  r.waiting();
  // The command line reads with the clock of the machine: the clock of the test is set to the same moment, and stands.
  r.world.clock.set(Date.now());
  const line = await r.run("digest");
  assert.equal(line.code, 0, line.raw);
  const slice = KERNEL_MODULES.find((one) => one.id === "digest")?.slices?.[0];
  assert.ok(slice !== undefined, "the module `digest` registers one slice");
  const drawn = slice.read({ ctx: r.world.ctx, state: {} }) as Digest;
  const { ok: _ok, at: _at, since: _since, ...printed } = line.line;
  const { at: _atOfSlice, since: _sinceOfSlice, ...rest } = drawn;
  assert.deepEqual(rest, printed);
  assert.equal(drawn.hours, DIGEST_HOURS, "the slice is of a day, as the command is unless said");
});
