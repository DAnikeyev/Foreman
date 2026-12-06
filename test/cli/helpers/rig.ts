// A company of the test's own for the command line: a folder in the temporary files (its config files
// are in company.ts), the command line run in the test's own process with its output kept, and a fake
// of what the composition root gives (§7.11). Nothing here reaches the machine: no model, no network;
// the port of the company is 0, so a launcher command asks no port of the machine (§2.4).
//
// The command line opens its context with the clock of the machine (§7.11), so the clock of the
// company starts where the machine's is: what the test's own queue writes and what a command writes
// are read by the other as of now.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { runCli } from "../../../src/cli/index.ts";
import type { CliDeps, CliIo, Extensions, LaunchResult } from "../../../src/cli/index.ts";
import { execute, iso, nextId } from "../../../src/core/index.ts";
import { createQueue, createValidatorRegistry } from "../../../src/jobs/index.ts";
import type { EnqueueInput, Job, Queue, TodoInput } from "../../../src/jobs/index.ts";
import { startRun } from "../../../src/pipeline/index.ts";
import type { Run as PipelineRun } from "../../../src/pipeline/index.ts";
import { createTask } from "../../../src/roles/index.ts";
import { fakeClock } from "../../core/helpers/clock.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";
import { CHARTERS, PIPELINES, ROLES } from "./company.ts";

export const MINUTE = 60_000;
/** The name of the company of every test: what the opening line of a prompt shows. */
export const COMPANY = "Test desk";
/** The port of every company (§2.4): a launcher command then asks no port of the machine. */
export const PORT = 0;
/** The run the ticks of a test belong to. */
export const RUN = "r-1";

/** A line as a command printed it. */
export interface Line {
  ok: boolean;
  [field: string]: unknown;
}

export interface Run {
  /** The words of the command. */
  argv: string[];
  /** The exit code. */
  code: number;
  /** The one line of stdout, as it went out. */
  raw: string;
  /** The one line, parsed. */
  line: Line;
  /** What was written to stderr, once an entry. */
  err: string[];
}

/** One call of the wiring: which of the five, the root it was given, and what beside it. */
export interface Call {
  which: "serve" | "start" | "stop" | "probe" | "extensions";
  root: string;
  options: Record<string, unknown>;
}

type Probe = { port: number | null; answer: unknown };
type Handle = { address: string; port: number; pid: number; done: Promise<void> };

/** What the fake of the wiring answers. What is left out answers as a company with no module and no server does (§7.11). */
export interface Script {
  serve?(root: string, options?: { port?: number }): Promise<Handle> | Handle;
  start?(root: string, options: { quiet: boolean }): Promise<LaunchResult> | LaunchResult;
  stop?(root: string): Promise<LaunchResult> | LaunchResult;
  probe?(root: string): Promise<Probe> | Probe;
  extensions?(root: string): Promise<Extensions> | Extensions;
}

/** What `start` answers when the test says nothing: a server up, on a number that is no port of the machine. */
const STARTED: LaunchResult = { ok: true, address: "http://127.0.0.1:4500", pid: 4500, opened: true };

/** An `Extensions` as a company without a module gives one (§7.11), with what a test changes: the sections, the checks and the handlers empty, the built-in transport alone, no role validated, and validators that know no role. */
export function noModule(change: Partial<Extensions> = {}): Extensions {
  return {
    settingsSections: () => [],
    healthChecks: () => [],
    transportIds: () => ["bridge"],
    validatedRoles: () => [],
    validators: () => createValidatorRegistry(),
    reportHandlers: () => [],
    ...change,
  };
}

export interface Rig {
  world: World;
  /** The test's own queue, on the test's own context: what seeds the company and reads it after. */
  queue: Queue;
  /** The root of the company: absolute. */
  root: string;
  /** What the command line is given: null until `wire`, as nothing is wired. */
  deps: CliDeps | null;
  /** Every call of the fake, in their order. Empty while nothing is wired. */
  readonly calls: Call[];
  /** Runs the command line in this process with the rig's `deps`. Fails unless stdout holds exactly one line, a JSON object with `ok`. */
  run(...argv: string[]): Promise<Run>;
  /** Makes the fake of the wiring with what `script` says; each of the five notes its call. */
  wire(script?: Script): void;
  /** A task of a role (the writer's unless said), queued by the operator through the roles' own door. */
  task(role?: string, text?: string): Job;
  /** A tick of the run r-1 at the stage "draft", queued as the pipeline queues it. The row of the run is written for it. */
  tick(): Job;
  /** Opens a to-do for the operator. */
  todo(overrides?: Partial<TodoInput>): Job;
  /** A run that waits at its gate, as the engine leaves it (§6.3.8): the run and its stage `waiting`, and the to-do of the gate. Gives the id of the run. */
  waiting(pipeline?: string): string;
  /** A run that failed at its first stage, as the engine leaves it (§6.3.5). Gives the id of the run. */
  failed(pipeline?: string): string;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Writes a file under the root, with its folders. */
  write(path: string, text: string): void;
  /** Makes the working folder the root. Gives the folder the process stood in; it is put back before the folder is removed. */
  enter(): string;
}

export interface RigOptions {
  world?: WorldOptions;
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  const given = options.world;
  const world = makeWorld({
    ...given,
    company: { name: COMPANY, server: { port: PORT }, ...given?.company },
    // A test that gives no roles has the three, and one that gives no pipelines has the two.
    roles: given && "roles" in given ? given.roles : ROLES,
    pipelines: given && "pipelines" in given ? given.pipelines : PIPELINES,
    files: { ...CHARTERS, ...given?.files },
    // The command line reads the clock of the machine: the company's starts there.
    clock: given?.clock ?? fakeClock(Date.now()),
  });
  const queue = createQueue(world.ctx);
  const root = world.root;

  let deps: CliDeps | null = null;
  const calls: Call[] = [];
  let wasCwd: string | undefined;
  // The session of the test says where the company is (§6.18): a command needs no `--root`, and a test that gives one, or changes the working folder, tests the root itself.
  const wasRoot = process.env.FOREMAN_ROOT;
  process.env.FOREMAN_ROOT = root;

  t.after(async () => {
    if (wasRoot === undefined) delete process.env.FOREMAN_ROOT;
    else process.env.FOREMAN_ROOT = wasRoot;
    // The working folder first: Windows removes no folder a process stands in.
    if (wasCwd !== undefined) process.chdir(wasCwd);
    await world.close();
  });

  const run = async (...argv: string[]): Promise<Run> => {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      out: (text) => void out.push(text),
      err: (text) => void err.push(text),
    };
    const code = await runCli(argv, deps, io);
    // §6.18: exactly one line on stdout, a JSON object, always with `ok`. Said of every command of every test.
    const said = argv.join(" ");
    assert.equal(out.length, 1, `"${said}" wrote ${out.length} lines on stdout: ${JSON.stringify(out)}`);
    const raw = out[0];
    assert.equal(raw.includes("\n"), false, `"${said}" wrote a line break inside its line`);
    const line = JSON.parse(raw) as Line;
    assert.equal(typeof line.ok, "boolean", `"${said}" wrote a line without a boolean ok: ${raw}`);
    return { argv, code, raw, line, err };
  };

  const wire = (script: Script = {}): void => {
    const note = (which: Call["which"], at: string, more: Record<string, unknown> = {}): void => {
      calls.push({ which, root: at, options: more });
    };
    const noServer = (): Extensions => noModule();
    const shortServer = (_: string, port?: { port?: number }): Handle => ({ address: STARTED.address as string, port: port?.port ?? 4500, pid: 4500, done: Promise.resolve() });
    deps = {
      serve: async (at, port) => {
        note("serve", at, port ?? {});
        return await (script.serve ?? shortServer)(at, port);
      },
      launcher: {
        start: async (at, quiet) => {
          note("start", at, { ...quiet });
          return await (script.start ?? ((): LaunchResult => STARTED))(at, quiet);
        },
        stop: async (at) => {
          note("stop", at);
          return await (script.stop ?? ((): LaunchResult => ({ ok: true, running: false })))(at);
        },
        probe: async (at) => {
          note("probe", at);
          return await (script.probe ?? ((): Probe => ({ port: null, answer: null })))(at);
        },
      },
      extensions: async (at) => {
        note("extensions", at);
        return await (script.extensions ?? noServer)(at);
      },
    };
  };

  /** The moment of the company, as a column keeps it. */
  const at = (): string => iso(world.clock.now());
  /** The ledger of the company: the two tables below are the pipeline's. */
  const ledger = world.ctx.ledger;

  return {
    world,
    queue,
    root,
    get deps(): CliDeps | null {
      return deps;
    },
    set deps(wired: CliDeps | null) {
      deps = wired;
    },
    calls,
    run,
    wire,
    task: (role = "writer", text) => createTask(world.ctx, queue, { role, task: text, origin: "operator" }),
    tick: () => {
      const id = nextId(world.ctx, "job");
      const moment = at();
      // The table of the runs is the pipeline's: one row is written for the tick, as the engine writes it when it claims the run.
      execute(ledger, "INSERT OR IGNORE INTO runs (id, pipeline, status, origin, createdAt, startedAt) VALUES (?, 'brief', 'running', 'operator', ?, ?)", [RUN, moment, moment]);
      return queue.enqueue({
        id,
        kind: "tick",
        role: "writer",
        title: "Write the draft",
        prompt: `# Tick ${id}: Write the draft\n\nWrite the draft.\n`,
        task: ["Write the draft."],
        writes: [{ path: `company/runs/${RUN}/draft.md`, shape: "The written file" }],
        origin: "pipeline",
        runId: RUN,
        stage: "draft",
      } satisfies EnqueueInput);
    },
    todo: (overrides = {}) => queue.openTodo({ title: "A to-do", note: "For the operator.", origin: "operator", ...overrides }),
    waiting: (pipeline = "release") => {
      // The run is started as the operator starts it, and its first stage is said done: the engine did that before it came to the gate.
      const started = startRun(world.ctx, { pipeline, origin: "operator" });
      const todo = queue.openTodo({ title: "Approve the release", origin: "pipeline", note: `run ${started.id} waits at stage approve`, onceKey: `stage:${started.id}:approve` });
      execute(ledger, "UPDATE runs SET status = 'waiting', startedAt = ?, waitingFor = ? WHERE id = ?", [at(), todo.id, started.id]);
      execute(ledger, "UPDATE stages SET status = 'done', attempts = 1, startedAt = ?, endedAt = ? WHERE runId = ? AND position = 0", [at(), at(), started.id]);
      execute(ledger, "UPDATE stages SET status = 'waiting', attempts = 1, startedAt = ?, jobId = ? WHERE runId = ? AND position = 1", [at(), todo.id, started.id]);
      return started.id;
    },
    failed: (pipeline = "brief") => {
      const started = startRun(world.ctx, { pipeline, origin: "operator" });
      const said = "the draft was not written";
      execute(ledger, "UPDATE runs SET status = 'failed', startedAt = ?, endedAt = ?, error = ? WHERE id = ?", [at(), at(), said, started.id]);
      execute(ledger, "UPDATE stages SET status = 'failed', attempts = 1, startedAt = ?, endedAt = ?, error = ? WHERE runId = ? AND position = 0", [at(), at(), said, started.id]);
      return started.id;
    },
    file: (path) => join(root, ...path.split("/")),
    write: (path, text) => {
      const to = join(root, ...path.split("/"));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, text, "utf8");
    },
    enter: (): string => {
      // Called once: the second call must not take the root for the folder the process stood in.
      wasCwd ??= process.cwd();
      process.chdir(root);
      return wasCwd;
    },
  };
}

/** The job of a line, as the queue gives one. */
export function jobOf(line: Line): Job {
  return line.job as Job;
}

/** The run of a line, as the pipeline gives one. */
export function runOf(line: Line): PipelineRun {
  return line.run as PipelineRun;
}

/** The codes of the findings of a `doctor`, in their order. */
export function codesOf(line: Line): string[] {
  return (line.findings as { code: string }[]).map((one) => one.code);
}

/** Says that a moment the command line wrote is `ms` after `from`: as near as a command takes to run. */
export function about(moment: string | null, from: number, ms: number): void {
  assert.ok(moment !== null, "the moment is there");
  const delta = Date.parse(moment) - from;
  assert.ok(delta >= ms - MINUTE / 2 && delta <= ms + MINUTE / 2, `${moment} is ${delta} ms after the moment of the test, and not ${ms}`);
}
