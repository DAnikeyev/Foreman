// The routine (§6.4.7): the timer that starts a run of the company's pipeline when its moment comes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, iso } from "../../src/core/index.ts";
import { listRuns, routineTimer } from "../../src/pipeline/index.ts";
import { createTimers } from "../../src/timers/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { jobStage, rig } from "./helpers/rig.ts";

/** A local moment, made with the `Date` constructor from the calendar: a test never writes a zone offset (§2.4). */
function local(hour: number): number {
  return new Date(2026, 0, 15, hour, 0, 0, 0).getTime();
}

test("32. the routine timer queues a run; with a run of its pipeline queued or running, it is skipped", (t) => {
  const r = rig(t);
  const timer = routineTimer(r.world.ctx);
  assert.deepEqual([timer.id, timer.title, timer.spec], ["routine", "Routine", { kind: "daily", time: "09:00" }]);
  assert.deepEqual(timer.fire(r.world.ctx), { note: "run r-1 queued" });
  // The run was started by the routine, not by the rig: it is read by its id.
  const started = r.run("r-1");
  assert.deepEqual([started?.status, started?.origin, started?.pipeline], ["queued", "timer", "brief"]);
  assert.deepEqual(timer.fire(r.world.ctx), { skipped: "run r-1 is queued" });
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', owner = 1 WHERE id = 'r-1'");
  assert.deepEqual(timer.fire(r.world.ctx), { skipped: "run r-1 is running" });
  // A run that waits gave the pipeline up (§6.3.1): the routine starts another.
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'waiting' WHERE id = 'r-1'");
  assert.deepEqual(timer.fire(r.world.ctx), { note: "run r-2 queued" });
  assert.deepEqual(timer.fire(r.world.ctx), { skipped: "run r-2 is queued" });
  // A run that ended is no run in the way.
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'failed' WHERE id = 'r-2'");
  assert.deepEqual(timer.fire(r.world.ctx), { note: "run r-3 queued" });
});

test("the routine starts the pipeline the company names, else the first of the file; what is wrong there fails the timer", (t) => {
  const r = rig(t, {
    world: {
      company: { routine: { pipeline: "notes" } },
      pipelines: { pipelines: [{ id: "brief", title: "A brief", stages: [jobStage("draft")] }, { id: "notes", title: "Notes", stages: [jobStage("notes")] }] },
    },
  });
  routineTimer(r.world.ctx).fire(r.world.ctx);
  assert.equal(r.run("r-1")?.pipeline, "notes");
  // A pipeline the file has not: refused, and nothing is written.
  const other = rig(t, { world: { company: { routine: { pipeline: "nope" } } } });
  refusal(() => routineTimer(other.world.ctx).fire(other.world.ctx), 404, 'no pipeline "nope": the pipelines are brief');
  assert.deepEqual(listRuns(other.world.ctx), []);
  // No file, no pipeline to start.
  const empty = rig(t, { world: { pipelines: undefined } });
  refusal(() => routineTimer(empty.world.ctx).fire(empty.world.ctx), 404, "there is no pipeline to start: company/config/pipeline.json holds none");
});

test("through the timers: the routine is registered like any timer, and the event says what its moment did", (t) => {
  const r = rig(t);
  const timers = createTimers(r.world.ctx);
  timers.register(routineTimer(r.world.ctx));
  // Eight in the morning of the day: the next moment of the routine is nine.
  r.world.clock.set(local(8));
  timers.set("routine", { enabled: true });
  assert.deepEqual(timers.get("routine")?.spec, { kind: "daily", time: "09:00" });
  r.world.clock.set(local(9));
  assert.deepEqual(timers.check(), [{ id: "routine", dueAt: iso(local(9)), result: { note: "run r-1 queued" } }]);
  // The line of the change of the timer comes first; then the run the moment queued, then the moment.
  assert.deepEqual(r.messages().slice(1), ["run r-1 queued (timer): brief", "routine fired: run r-1 queued"]);
  // A moment is skipped, never two runs of one pipeline.
  r.world.clock.set(local(9) + 24 * 60 * 60_000);
  assert.deepEqual(timers.check(), [{ id: "routine", dueAt: iso(local(9) + 24 * 60 * 60_000), result: { skipped: "run r-1 is queued" } }]);
});

test("a run the routine starts inside the transaction of its moment is told of once that transaction has ended", async (t) => {
  const r = rig(t);
  // An engine that does not look by itself: only what it is told of is looked at here.
  const engine = r.engine({ lookMs: 60_000 });
  let told = 0;
  engine.onChange(() => {
    told += 1;
  });
  const timers = createTimers(r.world.ctx);
  timers.register(routineTimer(r.world.ctx));
  r.world.clock.set(local(8));
  timers.set("routine", { enabled: true });
  r.world.clock.set(local(9));
  timers.check();
  // The transaction of the timers is still open on this stack: nothing is told while it may be undone.
  assert.equal(told, 0);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(told, 1);
});
