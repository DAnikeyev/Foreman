// The schedule of a role in a copy of the example (docs/ARCHITECTURE.md, section 7.14, test 8). A
// schedule is a timer of the kernel whose action queues a task of the role: at its moment one task of
// the default is queued, and never a second while one waits or is with a worker. The clock is the
// test's: it is set to the moment, and the timers are checked as a server checks them every so often
// (section 6.4.3), without waiting for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/index.ts";
import type { Job, TimerRow } from "../../src/index.ts";
import { story } from "./helpers/pass.ts";
import { body, rig } from "./helpers/rig.ts";
import { offer, take } from "./helpers/work.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The name of the worker. */
const ANN = "ann";
/** What the schedule of the researcher says when it made nothing because a task of the role is there already. */
const WAITS = "a task of the researcher role waits already or is with a worker";

/** The day of a moment as the title of a task writes it: from the calendar of the machine's zone. */
function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The first moment of the local `time` after `ms`, on the calendar of the machine's zone: what a daily schedule means (section 6.4.2). */
function nextDaily(ms: number, time: string): number {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const date = new Date(ms);
  const at = (days: number): number => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour, minute, 0, 0).getTime();
  const today = at(0);
  return today > ms ? today : at(1);
}

test("8. timer on role:researcher: at the moment a task of the researcher is queued; a second moment with the first task still queued queues nothing", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const served = await r.serve({ app });
  const start = r.clock.now();
  const roles = (JSON.parse(r.read("company/config/roles.json")) as { roles: { id: string; defaultTask: string[] }[] }).roles;
  const defaults = Object.fromEntries(roles.map((role) => [role.id, role.defaultTask])) as Record<string, string[]>;
  const row = (id: string): TimerRow => app.timers.get(id) as TimerRow;
  const tasks = (): Job[] => app.queue.list({ kind: "task" }).map((view) => app.queue.get(view.id) as Job);

  // Both schedules are off, as the example ships them: whatever the clock says, days on, nothing is due.
  assert.deepEqual(
    app.timers.list().map((one) => [one.id, one.enabled, one.nextRunAt]),
    [
      ["role:researcher", false, null],
      ["role:reviewer", false, null],
      ["routine", false, null],
    ],
  );
  r.clock.advance(3 * DAY);
  assert.deepEqual(app.timers.check(), []);
  assert.deepEqual(tasks(), []);
  r.clock.set(start);

  // The operator turns the schedule of the researcher on, from the page. Its next moment is nine o'clock: the first after now.
  const on = await served.post("/api/timers/role:researcher", { enabled: true });
  assert.equal(on.status, 200);
  const nine = nextDaily(start, "09:00");
  assert.deepEqual(body<{ timer: TimerRow }>(on).timer, {
    id: "role:researcher",
    title: "Researcher: schedule",
    spec: { kind: "daily", time: "09:00" },
    enabled: true,
    nextRunAt: iso(nine),
    lastFiredAt: null,
    lastFiredKey: null,
    lastError: null,
    updatedAt: iso(start),
  });

  // Before the moment nothing is queued, however often the timers are checked.
  r.clock.set(nine - 1);
  assert.deepEqual(app.timers.check(), []);
  assert.deepEqual(tasks(), []);

  // At the moment: one task of the researcher with the default task of the role, of the timer's origin. The schedule has moved on to the next day.
  r.clock.set(nine);
  const fired = app.timers.check();
  const first = tasks();
  assert.equal(first.length, 1);
  const task = first[0] as Job;
  assert.deepEqual(fired, [{ id: "role:researcher", dueAt: iso(nine), result: { note: `task ${task.id} queued` } }]);
  assert.deepEqual([task.kind, task.role, task.origin, task.status, task.parentId, task.availableAt, task.attempts], ["task", "researcher", "timer", "queued", null, iso(nine), 0]);
  assert.deepEqual([task.title, task.task], [`Researcher — ${localDay(nine)}`, defaults.researcher]);
  assert.ok((task.prompt as string).includes(`## The task\n${(defaults.researcher as string[])[0]}\n`), "the prompt asks the default task");
  assert.ok((task.prompt as string).includes(`- company/reports/researcher/${localDay(nine)}-${task.id}.md: `), "and names the report to write");
  assert.deepEqual(story(app.ctx, task.id), [["job.created", `${task.id} queued: researcher — ${task.title} (timer)`]]);
  assert.deepEqual([row("role:researcher").nextRunAt, row("role:researcher").lastFiredAt, row("role:researcher").lastError], [iso(nextDaily(nine, "09:00")), iso(nine), null]);

  // The moment is spent: a second check at it, and one a minute later, queue nothing.
  assert.deepEqual(app.timers.check(), []);
  r.clock.advance(MINUTE);
  assert.deepEqual(app.timers.check(), []);
  assert.deepEqual(tasks().map((one) => one.id), [task.id]);

  // The next day, with the first task still waiting in the queue: the moment comes and goes, and the schedule says why it made nothing.
  const tomorrow = nextDaily(nine, "09:00");
  r.clock.set(tomorrow);
  assert.deepEqual(app.timers.check(), [{ id: "role:researcher", dueAt: iso(tomorrow), result: { skipped: WAITS } }]);
  assert.deepEqual(tasks().map((one) => one.id), [task.id], "no second task");
  assert.equal(row("role:researcher").nextRunAt, iso(nextDaily(tomorrow, "09:00")), "and the schedule moved on all the same");

  // A task that is with a worker counts the same. Fire now runs the action as the moment does, and the schedule does not move.
  r.clock.advance(2 * MINUTE);
  const held = take(app, app.queue.get(task.id) as Job, ANN);
  const scheduled = row("role:researcher").nextRunAt;
  assert.deepEqual(app.timers.runNow("role:researcher"), { id: "role:researcher", dueAt: null, result: { skipped: WAITS } });
  assert.deepEqual([tasks().length, row("role:researcher").nextRunAt], [1, scheduled]);

  // The worker does the task and reports. A day on, with no task of the role waiting, the moment queues the next one, and its prompt names the report before it.
  r.write(held.writes[0] as string, "# A report\n\n## Findings\n\n- One finding, from company/notes/a.md.\n");
  assert.equal((await offer(app, held, held.writes[0] as string)).status, "done");
  const dayAfter = nextDaily(tomorrow, "09:00");
  r.clock.set(dayAfter);
  const again = app.timers.check();
  const second = tasks();
  assert.equal(second.length, 2);
  const next = second.find((one) => one.id !== task.id) as Job;
  assert.deepEqual(again, [{ id: "role:researcher", dueAt: iso(dayAfter), result: { note: `task ${next.id} queued` } }]);
  assert.deepEqual([next.status, next.origin, next.title], ["queued", "timer", `Researcher — ${localDay(dayAfter)}`]);
  assert.ok(
    (next.prompt as string).includes(`- Your previous report, what you said last time: ${held.writes[0]}. Read it first: this task may continue it.`),
    "a role is its charter and its files, not a session: the report before is named, and nothing else is carried over",
  );

  // The reviewer's schedule is turned on with the call `timer on` makes. At its moment, half an hour later, a task of the reviewer is queued: both roles get their tasks.
  const turned = app.timers.set("role:reviewer", { enabled: true });
  const halfPast = nextDaily(dayAfter, "09:30");
  assert.deepEqual([turned.enabled, turned.nextRunAt, turned.spec], [true, iso(halfPast), { kind: "daily", time: "09:30" }]);
  r.clock.set(halfPast);
  const review = app.timers.check();
  const all = tasks();
  assert.equal(all.length, 3);
  const judged = all.find((one) => one.role === "reviewer") as Job;
  assert.deepEqual(review, [{ id: "role:reviewer", dueAt: iso(halfPast), result: { note: `task ${judged.id} queued` } }]);
  assert.deepEqual(
    [judged.origin, judged.title, judged.task, judged.writes[0]],
    ["timer", `Reviewer — ${localDay(halfPast)}`, defaults.reviewer, `company/reports/reviewer/${localDay(halfPast)}-${judged.id}.json`],
  );

  // Turned off from the page, a schedule makes nothing: a day on, at the moment of both, the researcher's alone comes.
  const off = await served.post("/api/timers/role:reviewer", { enabled: false });
  const turnedOff = body<{ timer: TimerRow }>(off).timer;
  assert.deepEqual([off.status, turnedOff.enabled, turnedOff.nextRunAt, turnedOff.spec], [200, false, null, { kind: "daily", time: "09:30" }], "turned off, and its schedule kept");
  r.clock.set(nextDaily(halfPast, "09:30"));
  assert.deepEqual(
    app.timers.check().map((one) => [one.id, one.result]),
    [["role:researcher", { skipped: WAITS }]],
  );
  assert.equal(tasks().filter((one) => one.role === "reviewer").length, 1);
});
