// The hooks (§6.3.12): called by the engine at the end of a look, from the event log, after the change;
// in the order of registration; one that throws changes nothing and is said in the log; what was
// written before the engine started is never hooked; and more than a page of events is read behind
// itself. With them: the step registry.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, execute, iso } from "../../src/core/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import { cancelRun } from "../../src/pipeline/index.ts";
import type { StageDefinition } from "../../src/pipeline/index.ts";
import { configError } from "../core/helpers/check.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { gate, pipelineFile, rig, stepStage } from "./helpers/rig.ts";

const build: StageDefinition = { id: "mod:build", title: "Build", effect: "internal", run: () => {} };

test("30. hooks are called in the order of registration at the four moments; one that throws writes hook.failed and changes nothing", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build"), gate("ok")]) } });
  r.steps.add(build);
  const calls: string[] = [];
  r.hooks.add("alpha", {
    runStarted: ({ run }) => {
      calls.push(`alpha runStarted ${run.status}`);
    },
    stageStarted: ({ stage }) => {
      calls.push(`alpha stageStarted ${stage.name} ${stage.status}`);
    },
    stageEnded: ({ stage }) => {
      calls.push(`alpha stageEnded ${stage.name} ${stage.status}`);
    },
    runEnded: ({ run }) => {
      calls.push(`alpha runEnded ${run.status}`);
    },
  });
  r.hooks.add("beta", {
    runStarted: ({ run }) => {
      calls.push(`beta runStarted ${run.id}`);
    },
    stageEnded: ({ stage }) => {
      calls.push(`beta stageEnded ${stage.name}`);
      throw new Error("the chat is away");
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "waiting", "the run to wait at the gate");
  // The hooks of a look are called at its end, event by event, and list by list.
  await until(() => calls.includes("beta stageEnded ok"), "the hooks of the gate");
  // A hook of a start is told of a start, though the gate went on to wait in the same look.
  assert.deepEqual(calls, [
    "alpha runStarted running",
    "beta runStarted r-1",
    "alpha stageStarted build running",
    "alpha stageEnded build done",
    "beta stageEnded build",
    "alpha stageStarted ok running",
    "alpha stageEnded ok waiting",
    "beta stageEnded ok",
  ]);
  // A hook that throws is said in the log with its owner and its name, and changed nothing.
  assert.deepEqual(
    r.events().filter((event) => event.kind === "hook.failed").map((event) => [event.message, event.data, event.runId]),
    [
      ["hook beta.stageEnded: the chat is away", { run: "r-1", stage: "build" }, "r-1"],
      ["hook beta.stageEnded: the chat is away", { run: "r-1", stage: "ok" }, "r-1"],
    ],
  );
  assert.deepEqual([r.run(run)?.status, r.stage("build", run).status, r.stage("ok", run).status, r.todos().length], ["waiting", "done", "waiting", 1]);

  // A run cancelled by cancelRun from another context is hooked at the next look.
  const other = r.world.reopen();
  cancelRun(other, createQueue(other), run.id);
  await until(() => calls.includes("alpha runEnded cancelled"), "the hook of the cancellation");
  assert.equal(calls.at(-1), "alpha runEnded cancelled");
  // Every run.cancelled calls runEnded, also for a run that never started (§6.3.12).
  const queued = r.start();
  cancelRun(r.world.ctx, r.queue, queued.id);
  await until(() => calls.filter((call) => call === "alpha runEnded cancelled").length === 2, "the hook of the run that never started");
  assert.equal(calls.some((call) => call.endsWith("r-2")), false);
});

test("30. … and the events written before the engine started are never hooked", async (t) => {
  const r = rig(t);
  const calls: string[] = [];
  r.hooks.add("gamma", {
    runStarted: () => {
      calls.push("runStarted");
    },
    stageStarted: () => {
      calls.push("stageStarted");
    },
    stageEnded: () => {
      calls.push("stageEnded");
    },
    runEnded: () => {
      calls.push("runEnded");
    },
  });
  // A run that ended while no engine ran: it is not announced again.
  const run = r.start();
  cancelRun(r.world.ctx, r.queue, run.id);
  assert.deepEqual(r.kinds(), ["run.queued", "run.cancelled"]);
  await r.engine().start();
  await sleep(100);
  assert.deepEqual(calls, []);
});

test("40. hooks of two owners are called in the order of registration; one that throws writes hook {owner}.{name}: {message}", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build")]) } });
  r.steps.add(build);
  const calls: string[] = [];
  r.hooks.add("one", {
    runStarted: () => {
      calls.push("one runStarted");
    },
    runEnded: () => {
      calls.push("one runEnded");
      throw new Error("the first failure");
    },
  });
  r.hooks.add("two", {
    runStarted: () => {
      calls.push("two runStarted");
      throw new Error("the second failure");
    },
    runEnded: () => {
      calls.push("two runEnded");
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  await until(() => calls.includes("two runEnded"), "the hooks of the end");
  // A hook that throws does not keep the next one from being called.
  assert.deepEqual(calls, ["one runStarted", "two runStarted", "one runEnded", "two runEnded"]);
  assert.deepEqual(r.messages().filter((message) => message.startsWith("hook ")), ["hook two.runStarted: the second failure", "hook one.runEnded: the first failure"]);
  assert.equal(r.run(run)?.status, "done");
  // What each registered, with who registered it, in the order of registration.
  assert.deepEqual(r.hooks.list().map((owned) => owned.owner), ["one", "two"]);
});

test("41. more than 500 events written while the engine did not look are all hooked, in the order of the log", async (t) => {
  const r = rig(t);
  const run = r.start();
  // A run that runs elsewhere: its owner is alive and beating, so the engine follows nothing.
  execute(r.world.ctx.ledger, "UPDATE runs SET status = 'running', owner = 303, startedAt = ?, heartbeatAt = ? WHERE id = ?", [iso(r.t0), iso(r.t0), run.id]);
  execute(r.world.ctx.ledger, "UPDATE stages SET status = 'running', attempts = 1 WHERE runId = ?", [run.id]);
  // An engine whose next look is a minute away: what is written now is written while it does not look.
  const engine = r.engine({ lookMs: 60_000, alive: () => true });
  await engine.start();
  assert.deepEqual(engine.following(), []);
  // A page of the log is 500. A test writes more starts of stages than that, each of a stage of its own.
  const total = 520;
  const ledger = r.world.ctx.ledger;
  for (let at = 1; at <= total; at += 1) {
    execute(ledger, "INSERT INTO stages (runId, name, title, position, kind, status, attempts, activeMs, waitedMs, log) VALUES (?, ?, ?, ?, 'step', 'pending', 0, 0, 0, '')", [
      run.id,
      `stage-${at}`,
      `Stage ${at}`,
      at,
    ]);
    addEvent(ledger, { at: iso(r.t0), kind: "run.stage.started", message: `stage stage-${at} started (attempt 1)`, runId: run.id, data: { run: run.id, stage: `stage-${at}` } });
  }
  const seen: number[] = [];
  // The stage of each event is read when it is hooked: its place in the run says which event it was.
  r.hooks.add("counter", {
    stageStarted: ({ stage }) => {
      seen.push(stage.position);
    },
  });
  assert.deepEqual(seen, []);
  engine.wake();
  await until(() => seen.length === total, "every event to be hooked");
  assert.deepEqual(seen, Array.from({ length: total }, (_, at) => at + 1));
});

test("the step registry knows a step by its id and refuses an id twice", (t) => {
  const r = rig(t);
  const check: StageDefinition = { id: "mod:check", title: "Check", effect: "external", run: () => {} };
  r.steps.add(build);
  r.steps.add(check);
  assert.deepEqual(r.steps.ids(), ["mod:build", "mod:check"]);
  assert.equal(r.steps.get("mod:build"), build);
  assert.equal(r.steps.get("nope"), undefined);
  configError(() => r.steps.add({ ...build, title: "Another build" }), 'the step "mod:build" is registered twice: every step has one definition');
  // The first stays, and nothing changed.
  assert.equal(r.steps.get("mod:build")?.title, "Build");
  assert.deepEqual(r.steps.ids(), ["mod:build", "mod:check"]);
});
