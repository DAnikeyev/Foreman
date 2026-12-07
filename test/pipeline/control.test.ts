// What a step is given and what is written for it while it runs (§6.3.5, §6.3.11): the heartbeat of
// the run, at every moment the engine follows it; and a child process started by `runCommand`, with
// what the spawn was given, its lines in the log of the stage, and its stop by its handle.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChildProcess } from "node:child_process";
import { iso } from "../../src/core/index.ts";
import { runCommand, stageLog, StageHalt } from "../../src/pipeline/index.ts";
import type { RunCommandResult, StageControl } from "../../src/pipeline/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { fakeChild } from "./helpers/child.ts";
import { pipelineFile, rig, stepStage } from "./helpers/rig.ts";

/** A control of a test's own that stops nothing: only what `runCommand` does with a child is looked at here. */
const quiet: StageControl = {
  check: () => {},
  get stopping(): boolean {
    return false;
  },
  halt: () => {},
  child: () => {},
  sleep: async () => {},
};

test("28. the heartbeat is written whenever the last one is heartbeatMs old", async (t) => {
  const r = rig(t);
  const run = r.start();
  // A second between two beats, so that a test moves the clock past it.
  const engine = r.engine({ heartbeatMs: 1000 });
  await engine.start();
  await until(() => r.ticks(run).length === 1, "the run to be claimed, and its tick made");
  const beatAt = (): string | null | undefined => r.run(run)?.heartbeatAt;
  // The claim beats.
  assert.equal(beatAt(), iso(r.t0));
  // Six hundred ms later the last beat is not old yet.
  r.world.clock.advance(600);
  await sleep(80);
  assert.equal(beatAt(), iso(r.t0));
  // A second after it, it is.
  r.world.clock.advance(400);
  await until(() => beatAt() === iso(r.t0 + 1000), "the second beat");
  // And a second after that one, to the millisecond.
  r.world.clock.advance(999);
  await sleep(80);
  assert.equal(beatAt(), iso(r.t0 + 1000));
  r.world.clock.advance(1);
  await until(() => beatAt() === iso(r.t0 + 2000), "the third beat");
});

test("the run beats while a step runs, and no more once it ended", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 10)]) } });
  let release: () => void = () => {};
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  });
  const run = r.start();
  const engine = r.engine({ heartbeatMs: 1000 });
  await engine.start();
  await until(() => r.stage("build", run).status === "running", "the step to run");
  assert.equal(r.run(run)?.heartbeatAt, iso(r.t0));
  r.world.clock.advance(1000);
  await until(() => r.run(run)?.heartbeatAt === iso(r.t0 + 1000), "the beat while the step runs");
  release();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  assert.deepEqual([r.run(run)?.heartbeatAt, r.run(run)?.owner], [null, null]);
});

test("31. runCommand starts the child with windowsHide and no shell, its lines go to the log of the stage, and a halt stops it by its handle", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([stepStage("build", "mod:build", 5)]) } });
  const child = fakeChild();
  const spawns: { file: string; args: string[]; options: Record<string, unknown> }[] = [];
  let result: RunCommandResult | undefined;
  r.steps.add({
    id: "mod:build",
    title: "Build",
    effect: "internal",
    run: async ({ control, log }) => {
      result = await runCommand(control, "tool", ["--say", "héllo"], {
        cwd: r.world.root,
        env: { PATH: "/nowhere" },
        tail: 2,
        spawn: (file, args, options) => {
          spawns.push({ file, args, options });
          // The output comes in two pieces, and the first ends between the two bytes of ö.
          const text = Buffer.from("first\nsecönd\nthird\n", "utf8");
          const between = text.indexOf(0xc3) + 1;
          setImmediate(() => {
            child.out(text.subarray(0, between));
            setImmediate(() => {
              child.out(text.subarray(between));
              child.err("a warning\n");
              child.close(3);
            });
          });
          return child.process;
        },
      });
      log(`the child ended with ${result.code}`);
    },
  });
  const run = r.start();
  await r.engine().start();
  await until(() => r.run(run)?.status === "done", "the run to be done");
  // What the spawn was given: an array of arguments, a hidden window, and no shell (§2.3).
  assert.deepEqual(spawns, [{ file: "tool", args: ["--say", "héllo"], options: { cwd: r.world.root, env: { PATH: "/nowhere" }, windowsHide: true, shell: false } }]);
  // The last two lines of a stream are kept, as asked; the code and the time are the child's own.
  assert.deepEqual([result?.code, result?.stdoutTail, result?.stderrTail, typeof result?.ms], [3, "secönd\nthird", "a warning", "number"]);
  // Each line of the output is a line of the stage's log, made whole again; an error line is told apart.
  assert.deepEqual(stageLog(r.world.ctx, run.id, "build"), ["first", "secönd", "third", "stderr: a warning", "the child ended with 3"]);
});

test("a child that could not be started says why, and has no code", async (t) => {
  const r = rig(t);
  const child = fakeChild();
  const result = await runCommand(quiet, "no-such-tool", [], {
    cwd: r.world.root,
    spawn: () => {
      setImmediate(() => child.fail("spawn no-such-tool ENOENT"));
      return child.process;
    },
  });
  assert.deepEqual([result.code, result.stdoutTail, result.stderrTail], [null, "", "spawn no-such-tool ENOENT"]);
});

test("a real child runs to its end: its code is its own, and its output is in the tails", async (t) => {
  const r = rig(t);
  const result = await runCommand(quiet, process.execPath, ["-e", "console.log('out one'); console.log('out two'); console.error('err one')"], { cwd: r.world.root });
  assert.deepEqual([result.code, result.stdoutTail, result.stderrTail], [0, "out one\nout two", "err one"]);
  assert.ok(result.ms >= 0);
});

test("a control that stops while the child runs: the child is stopped by its handle, and runCommand ends with StageHalt", async (t) => {
  const r = rig(t);
  const child = fakeChild();
  let stopping = false;
  const halting: StageControl = {
    check: () => {
      if (stopping) throw new StageHalt("cancel", "stage build cancelled by the operator");
    },
    get stopping(): boolean {
      return stopping;
    },
    halt: () => {
      stopping = true;
    },
    child: (registered: ChildProcess) => {
      stopping = true;
      registered.kill("SIGKILL");
    },
    sleep: async () => {},
  };
  const running = runCommand(halting, "tool", [], {
    cwd: r.world.root,
    spawn: () => child.process,
  });
  // The child was registered, and stopped, before anything was read of it.
  assert.deepEqual(child.kills, ["SIGKILL"]);
  await assert.rejects(running, (error: unknown) => error instanceof StageHalt && error.reason === "cancel" && error.message === "stage build cancelled by the operator");
});
