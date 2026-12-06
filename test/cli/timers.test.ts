// The timers from a terminal (§6.4.6, §6.4.7): read, changed and fired. Each change is the timers' own
// transaction; whether a spec is one is the timers' to say. The timers the command line knows are the
// kernel's, registered as a server registers them, so a company whose server never ran has them too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execute, iso, queryOne } from "../../src/core/index.ts";
import { getRun } from "../../src/pipeline/index.ts";
import { nextAt } from "../../src/timers/index.ts";
import type { TimerRow, TimerSpec } from "../../src/timers/index.ts";
import { runNode } from "../core/helpers/world.ts";
import { about, rig } from "./helpers/rig.ts";
import type { Line } from "./helpers/rig.ts";

/** The entry of the command line, as a process is started on it. */
const ENTRY = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));
const DAY: TimerSpec = { kind: "daily", time: "09:00" };
const IDS = "role:editor, role:reviewer, role:writer, routine";

/** How many rows the table of the timers holds. */
function rows(r: ReturnType<typeof rig>): number {
  return Number(queryOne(r.world.ctx.ledger, "SELECT COUNT(*) AS n FROM timers")?.n ?? 0);
}

/** The timer of a line. */
function timerOf(line: Line): TimerRow {
  return line.timer as TimerRow;
}

test("12. timer list, timer show, timer set, timer on, timer off, timer fire: each with its line and its refusal", async (t) => {
  const r = rig(t);
  // A command that asks for no timer registers none: it writes nothing to the table.
  for (const argv of [["job", "list"], ["run", "start"], ["settings"], ["doctor"]]) await r.run(...argv);
  assert.equal(rows(r), 0);

  const list = await r.run("timer", "list");
  assert.equal(list.code, 0);
  const timers = list.line.timers as TimerRow[];
  // The routine and one timer a role (§6.4.7), off as every timer starts, with the spec of the file.
  assert.deepEqual(
    timers.map((one) => [one.id, one.title, one.spec, one.enabled, one.nextRunAt, one.lastError]),
    [
      ["role:editor", "Editor: schedule", DAY, false, null, null],
      ["role:reviewer", "Reviewer: schedule", DAY, false, null, null],
      ["role:writer", "Writer: schedule", DAY, false, null, null],
      ["routine", "Routine", DAY, false, null, null],
    ],
  );
  assert.deepEqual((await r.run("timer", "show", "routine")).line, { ok: true, timer: timers[3] });
  const nobody = await r.run("timer", "show", "nope");
  assert.equal(nobody.code, 1);
  assert.equal(nobody.line.error, `no timer nope: the timers are ${IDS}`);
  assert.equal((await r.run("timer", "show")).line.error, "{id} is needed: timer show {id}");

  // A spec replaces the old one; the switch stays.
  const set = await r.run("timer", "set", "routine", '{"kind":"interval","everyMinutes":120}');
  assert.deepEqual([timerOf(set.line).spec, timerOf(set.line).enabled], [{ kind: "interval", everyMinutes: 120 }, false]);
  // The words after the id are the spec: a shell that lost the quotes around it splits the JSON into words.
  const split = await r.run("timer", "set", "routine", "{", '"kind": "daily",', '"time": "10:30"', "}");
  assert.deepEqual(timerOf(split.line).spec, { kind: "daily", time: "10:30" });
  // Not JSON: said here, with what to give. A spec that is JSON and is wrong: the timers' own message.
  const notJson = await r.run("timer", "set", "routine", "daily at ten");
  assert.equal(notJson.code, 1);
  assert.match(
    notJson.line.error as string,
    /^the spec is not JSON \(.+\): give it as JSON, for example '\{ "kind": "daily", "time": "09:00" \}'\. timer set \{id\} \{spec\}$/,
  );
  const wrong = await r.run("timer", "set", "routine", '{"kind":"daily","time":"9:00"}');
  assert.equal(wrong.line.error, 'timer routine: time must be "HH:MM", from 00:00 to 23:59 (got "9:00")');
  const past = await r.run("timer", "set", "routine", '{"kind":"one-shot","at":"2020-01-01T09:00:00Z"}');
  assert.equal(past.line.error, "timer routine: 2020-01-01T09:00:00.000Z is not after now: give a moment ahead");
  assert.deepEqual(timerOf((await r.run("timer", "show", "routine")).line).spec, { kind: "daily", time: "10:30" }, "a refused change writes nothing");

  // On: the next moment counts from now, in the local time of the machine. Off: nothing is due.
  const before = Date.now();
  const on = await r.run("timer", "on", "routine");
  assert.equal(timerOf(on.line).enabled, true);
  about(timerOf(on.line).nextRunAt, nextAt({ kind: "daily", time: "10:30" }, before) as number, 0);
  const off = await r.run("timer", "off", "routine");
  assert.deepEqual([timerOf(off.line).enabled, timerOf(off.line).nextRunAt], [false, null]);
  assert.equal((await r.run("timer", "on", "nope")).line.error, `no timer nope: the timers are ${IDS}`);

  // Fire runs the action now, and the schedule does not move. The routine never queues a second run of a pipeline whose run waits or goes on (§6.4.7).
  const busy = await r.run("timer", "fire", "routine");
  assert.deepEqual(busy.line, { ok: true, firing: { id: "routine", dueAt: null, result: { skipped: "run r-1 is queued" } } });
  await r.run("run", "cancel", "r-1");
  const fired = await r.run("timer", "fire", "routine");
  assert.deepEqual(fired.line, { ok: true, firing: { id: "routine", dueAt: null, result: { note: "run r-2 queued" } } });
  const run = getRun(r.world.ctx, "r-2")!;
  assert.deepEqual([run.pipeline, run.status, run.origin], ["brief", "queued", "timer"]);
  assert.equal(timerOf((await r.run("timer", "show", "routine")).line).enabled, false, "the switch is the operator's: a firing does not move it");
  assert.deepEqual((await r.run("timer", "fire", "routine")).line, {
    ok: true,
    firing: { id: "routine", dueAt: null, result: { skipped: "run r-2 is queued" } },
  });
  // A role's schedule queues the default task of the role, and never two.
  const role = await r.run("timer", "fire", "role:reviewer");
  const task = r.queue.list({ role: "reviewer" })[0];
  assert.equal(role.code, 0);
  assert.deepEqual(role.line, { ok: true, firing: { id: "role:reviewer", dueAt: null, result: { note: `task ${task.id} queued` } } });
  assert.deepEqual([task.kind, task.origin], ["task", "timer"]);
  assert.deepEqual((await r.run("timer", "fire", "role:reviewer")).line, {
    ok: true,
    firing: { id: "role:reviewer", dueAt: null, result: { skipped: "a task of the reviewer role waits already or is with a worker" } },
  });
  assert.equal((await r.run("timer", "fire", "nope")).code, 1);
  assert.equal(r.queue.list({ role: "reviewer" }).length, 1);
});

test("12b. a timer a module registered is changed from here once its row is there, and fired from a server alone", async (t) => {
  const r = rig(t);
  // The row a module's registration leaves: the table is the timers'.
  execute(
    r.world.ctx.ledger,
    "INSERT OR REPLACE INTO timers (id, title, kind, everyMinutes, time, weekday, at, enabled, nextRunAt, lastFiredAt, lastFiredKey, lastError, updatedAt) VALUES ('desk:mail', 'Mail', 'daily', NULL, '08:00', NULL, NULL, 0, NULL, NULL, NULL, NULL, ?)",
    [iso(Date.now())],
  );
  const list = await r.run("timer", "list");
  assert.deepEqual((list.line.timers as TimerRow[]).map((one) => one.id), ["desk:mail", ...IDS.split(", ")]);
  assert.equal(timerOf((await r.run("timer", "on", "desk:mail")).line).enabled, true);
  const fired = await r.run("timer", "fire", "desk:mail");
  assert.equal(fired.code, 1);
  assert.equal(fired.line.error, "timer desk:mail has no action in this process: fire it from the server, where its definition is registered");
  assert.equal(timerOf((await r.run("timer", "show", "desk:mail")).line).lastError, null, "a firing that did not happen fails nothing");
});

test("12c. what one command changed is there for the next, in a process of its own: the row is the one home of a timer's switch and spec (§6.23)", async (t) => {
  const r = rig(t);
  const set = await r.run("timer", "set", "role:writer", '{"kind":"weekly","time":"08:00","weekday":1}');
  assert.equal(timerOf(set.line).enabled, false);
  const on = await runNode([ENTRY, "timer", "on", "role:writer"], { env: { FOREMAN_ROOT: r.root } });
  assert.equal(on.code, 0, on.err);
  const after = timerOf((await r.run("timer", "show", "role:writer")).line);
  assert.deepEqual([after.spec, after.enabled], [{ kind: "weekly", time: "08:00", weekday: 1 }, true]);
});
