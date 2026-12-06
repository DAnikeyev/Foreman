// A company of the test's own for the pipeline: a temporary folder with one role, a pipeline and the
// queue; the step and hook registries of the test; and engines on a clock the test moves, each stopped
// before the folder is removed. Nothing here reaches the machine: no model, no network, and no child
// that the test does not start and stop itself.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { query, recentEvents } from "../../../src/core/index.ts";
import type { EventRow } from "../../../src/core/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { Job, Queue } from "../../../src/jobs/index.ts";
import { createEngine, createHookRegistry, createStepRegistry, getRun, stagesOf, startRun } from "../../../src/pipeline/index.ts";
import type { Engine, EngineOptions, HookRegistry, Run, Stage, StepRegistry } from "../../../src/pipeline/index.ts";
import { makeWorld, until } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** The name of the company of every test: what the opening line of a prompt shows. */
export const COMPANY = "Test desk";
const CHARTER = "company/roles/writer/charter.md";

/** One role, as `roles.json` writes it: its report is named by the day and by the job. */
export const ROLES = {
  roles: [
    {
      id: "writer",
      name: "Writer",
      purpose: "Writes what the stage of a run asks for.",
      charter: CHARTER,
      defaultTask: ["Write what was asked."],
      writes: [{ path: "company/reports/writer/<day>-<job>.md", shape: "The report" }],
      commands: [],
      rules: ["Say where every number comes from."],
      manages: [],
      scheduleDefault: { kind: "daily", time: "09:00" },
    },
  ],
};

/** A stage of kind `job`, as `pipeline.json` writes it. */
export function jobStage(name: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name,
    title: `Write the ${name}`,
    kind: "job",
    role: "writer",
    authority: "propose",
    task: [`Write the ${name}.`],
    reads: ["company/runs/<run>/source.md"],
    notReads: [],
    writes: [{ path: `company/runs/<run>/${name}.md`, shape: "The written file" }],
    commands: [],
    rules: [],
    ...change,
  };
}

/** A stage of kind `step`, as `pipeline.json` writes it. */
export function stepStage(name: string, uses: string, limitMinutes = 1, change: Record<string, unknown> = {}): Record<string, unknown> {
  return { name, title: `Run the ${name}`, kind: "step", uses, limitMinutes, ...change };
}

/** A stage of kind `operator`: the gate. */
export function gate(name: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return { name, title: `Approve the ${name}`, kind: "operator", ...change };
}

/** What `pipeline.json` holds: one pipeline of the stages, unless its id or title are given. */
export function pipelineFile(stages: Record<string, unknown>[], id = "brief", title = "A brief"): Record<string, unknown> {
  return { pipelines: [{ id, title, stages }] };
}

export interface Rig {
  world: World;
  queue: Queue;
  steps: StepRegistry;
  hooks: HookRegistry;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** Starts a run of the first pipeline unless one is named. The first one started is the run that `run` and `stage` speak of. */
  start(pipeline?: string, origin?: "operator" | "timer"): Run;
  /** The first run started, unless one is named; undefined when there is none. */
  run(id?: string | Run): Run | undefined;
  /** A stage of a run by name: the first run's unless one is named. */
  stage(name: string, id?: string | Run): Stage;
  /** The stages of a run in their order: the first run's unless one is named. */
  stages(id?: string | Run): Stage[];
  /** The ticks of a run, oldest first; every tick of the run when no stage is named. */
  ticks(id?: string | Run, stage?: string): Job[];
  /** The to-dos of the queue, oldest first. */
  todos(): Job[];
  /** A worker takes the job, writes its report and completes it. Gives the job done. */
  work(job: Job, worker?: string): Promise<Job>;
  /** A worker takes the job and gives up on it. Gives the job as it stands. */
  fail(job: Job, reason: string, worker?: string): Promise<Job>;
  /** The events of the log, oldest first. */
  events(): EventRow[];
  /** The kinds of the events, oldest first. */
  kinds(): string[];
  /** The messages of the events, oldest first. */
  messages(): string[];
  /** An engine on this world, on the queue, the steps and the hooks of the rig. It is stopped before the folder is removed. */
  engine(options?: Partial<EngineOptions>): Engine;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Writes a file under the root. */
  write(path: string, text: string): void;
}

export interface RigOptions {
  world?: WorldOptions;
  /** For every engine of the test, unless the test gives others of its own: a look of 20 ms. */
  engine?: Partial<EngineOptions>;
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  const given = options.world;
  const world = makeWorld({
    ...given,
    company: { name: COMPANY, ...given?.company },
    // A test that gives no roles has no file of them.
    roles: given && "roles" in given ? given.roles : ROLES,
    // A test that gives no pipelines has one pipeline, of one job stage.
    pipelines: given && "pipelines" in given ? given.pipelines : pipelineFile([jobStage("draft")]),
    files: { [CHARTER]: "# Writer\n\nWrite what is asked, and say where every number comes from.\n", ...given?.files },
  });
  const queue = createQueue(world.ctx);
  const steps = createStepRegistry();
  const hooks = createHookRegistry();
  const engines: Engine[] = [];
  t.after(async () => {
    // Before the folder goes: an engine holds the ledger, and a step may hold a child.
    for (const engine of engines) await engine.stop();
    engines.length = 0;
    await world.close();
  });

  let first: string | undefined;
  /** The run a test speaks of: the run or the id it names, or else the first it started. */
  const idOf = (named: string | Run | undefined): string => (typeof named === "string" ? named : named === undefined ? (first ?? "") : named.id);
  const toFile = (path: string): string => join(world.root, ...path.split("/"));
  /** The jobs a test lists, oldest first: by when they were made, whatever they became. */
  const jobs = (where: string, params: (string | number)[]): Job[] =>
    query(world.ctx.ledger, `SELECT id FROM jobs WHERE ${where} ORDER BY createdAt, rowid`, params)
      .map((row) => queue.get(String(row.id)))
      .filter((job): job is Job => job !== undefined);

  return {
    world,
    queue,
    steps,
    hooks,
    t0: world.clock.now(),
    start: (pipeline, origin = "operator") => {
      const run = startRun(world.ctx, { pipeline, origin });
      first ??= run.id;
      return run;
    },
    run: (id) => getRun(world.ctx, idOf(id)),
    stage: (name, id) => stagesOf(world.ctx, idOf(id)).find((stage) => stage.name === name) as Stage,
    stages: (id) => stagesOf(world.ctx, idOf(id)),
    ticks: (id, stage) => jobs(stage === undefined ? "runId = ? AND kind = 'tick'" : "runId = ? AND stage = ? AND kind = 'tick'", stage === undefined ? [idOf(id)] : [idOf(id), stage]),
    todos: () => jobs("kind = 'todo'", []),
    work: async (job, worker = "ann") => {
      await queue.lease(job.id, worker);
      writeReport(world, job, `# ${job.title}\n\nAll is written.\n`);
      return queue.complete(job.id, job.writes[0]);
    },
    fail: async (job, reason, worker = "ann") => {
      await queue.lease(job.id, worker);
      return queue.fail(job.id, reason);
    },
    events: () => recentEvents(world.ctx.ledger, 500).reverse(),
    kinds: () => recentEvents(world.ctx.ledger, 500).map((one) => one.kind).reverse(),
    messages: () => recentEvents(world.ctx.ledger, 500).map((one) => one.message).reverse(),
    engine: (engineOptions) => {
      const engine = createEngine(world.ctx, { queue, steps, hooks, lookMs: 20, ...options.engine, ...engineOptions });
      engines.push(engine);
      return engine;
    },
    file: toFile,
    write: (path, text) => {
      mkdirSync(dirname(toFile(path)), { recursive: true });
      writeFileSync(toFile(path), text, "utf8");
    },
  };
}

/**
 * Fails the tick of a stage for good, as a worker that gives up each time would (§6.2.6). Each attempt
 * is held for a look, so that the stage's log tells of it; the clock is moved past each backoff.
 */
export async function failForGood(r: Rig, tick: Job, stage: string, reason: string): Promise<void> {
  const waits = [MINUTE, 5 * MINUTE];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await r.queue.lease(tick.id, "ann");
    await until(() => r.stage(stage).log.includes(`leased by ann (attempt ${attempt})`), `the log to tell of attempt ${attempt}`);
    await r.queue.fail(tick.id, reason);
    if (attempt < 3) {
      await until(() => r.stage(stage).log.includes(`after ${attempt} attempt`), "the log to tell of the backoff");
      r.world.clock.advance(waits[attempt - 1]);
    }
  }
}

/** Writes the report of a job where the job says it goes. */
export function writeReport(world: World, job: Job, text: string): void {
  const path = join(world.root, ...job.writes[0].split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

