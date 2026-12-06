// A company of the test's own for the transports: a queue in a temporary folder, the jobs a test puts
// in it, and the headless transports a test starts. Nothing here reaches the machine: no model, no
// network, and the clock is the test's. A transport started here is stopped before the folder goes,
// for Windows removes no folder a child of it still has a file in.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { execute, iso, nextId, query, recentEvents } from "../../../src/core/index.ts";
import type { Ctx, Row } from "../../../src/core/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { EnqueueInput, Job, Queue, QueueOptions } from "../../../src/jobs/index.ts";
import { createHeadlessTransport } from "../../../src/transports/index.ts";
import type { HeadlessConfig, TransportDeps, TransportHandle } from "../../../src/transports/index.ts";
import { makeWorld, until } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";
import type { FakeClock } from "../../core/helpers/clock.ts";
import { fakeSpawner } from "./spawner.ts";
import type { FakeSpawn, Start } from "./spawner.ts";

export const MINUTE = 60_000;
/** The name of the company of every test. */
export const COMPANY = "Test desk";
/** The run the ticks of a test belong to. */
const RUN = "r-1";
/** The section of a prompt the shared fake worker program reads. */
const SECTION = "## The exact files to write. No others.";
/** The command of the transport "cli" as every test starts it: the placeholders of §6.5.6, each one once. */
export const COMMAND = ["program", "--prompt-file", "{promptFile}", "--job", "{job}", "--root", "{root}", "--prompt", "{prompt}"];

/** A prompt in the shape of §6.6: whole, with the file to write under the section that names them. */
function promptOf(kind: "tick" | "task", id: string, serial: number, report: string): string {
  return [
    `# ${kind === "tick" ? "Tick" : "Task"} ${id}: Job ${serial}`,
    "",
    `One bounded piece of work for ${COMPANY}. Do only this, change nothing else, then report.`,
    "- Repository root. Run every command from there: <root>",
    "",
    "## The task",
    "Write the report.",
    "",
    "## What to read",
    "- Whatever the task names.",
    "",
    SECTION,
    `- ${report}: The report`,
    "",
    "## Rules",
    "- Never give a number without a source.",
    "",
    "## The exact commands to run, in order",
    `1. foreman tick done ${id} --ok ${report}`,
    "",
    "## How to report",
    `foreman tick done ${id} --ok ${report} checks every file above before the job is accepted.`,
    `If the work cannot be finished: foreman tick done ${id} --fail "the reason".`,
    "",
  ].join("\n");
}

/** A run for the ticks of a test: a tick's row names its run, the table is the pipeline's, and a test writes one row of it by hand. */
function seedRun(world: World, id: string): void {
  execute(world.ctx.ledger, "INSERT OR IGNORE INTO runs (id, pipeline, status, origin, createdAt) VALUES (?, 'brief', 'running', 'operator', ?)", [
    id,
    iso(world.clock.now()),
  ]);
}

export interface Rig {
  world: World;
  queue: Queue;
  /** The clock of the test: it moves only when the test moves it. */
  clock: FakeClock;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** Puts a task of the role "writer" in the queue, queued by the operator. */
  task(overrides?: Partial<EnqueueInput>): Job;
  /** Puts a tick of the run r-1 at the stage "draft" in the queue. */
  tick(overrides?: Partial<EnqueueInput>): Job;
  /** The first file a job writes: its report, relative to the root. */
  report(job: Pick<Job, "writes">): string;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Writes a job's report under the root: it is ready to be accepted. A handout is enough: what it writes is what a job and a handout share. */
  write(job: Pick<Job, "writes">, text?: string): void;
  /** The rows of `job_attempts`. */
  attempts(): Row[];
  /** The kinds of the events of the log, oldest first. */
  kinds(): string[];
  /** The messages of the events of the log, oldest first. */
  messages(): string[];
  /** What is stopped before the world closes, the last started first: a transport a test started. */
  readonly stops: { stop(): Promise<void> }[];
}

export interface RigOptions {
  world?: WorldOptions;
  queue?: QueueOptions;
}

export function rig(t: TestContext, options?: RigOptions): Rig {
  const world = makeWorld({ ...options?.world, company: { name: COMPANY, ...options?.world?.company } });
  const queue = createQueue(world.ctx, options?.queue);
  const stops: Rig["stops"] = [];
  t.after(async () => {
    // Every transport is stopped, even when the stop of one fails: one left looking would keep the process alive for ever. They end before the world closes, the last started first: Windows removes no folder a child of it still has a file in.
    const faults: unknown[] = [];
    for (const started of [...stops].reverse()) {
      try {
        await stopped(started);
      } catch (error) {
        faults.push(error);
      }
    }
    try {
      await world.close();
    } catch (error) {
      faults.push(error);
    }
    // The first fault is the one said: what came after it is its consequence, as a folder a child still has open.
    if (faults.length > 0) throw faults[0];
  });
  let serial = 0;
  const make = (kind: "tick" | "task", overrides: Partial<EnqueueInput> = {}): Job => {
    serial += 1;
    const id = overrides.id ?? nextId(world.ctx, "job");
    const report = `company/reports/writer/${id}.md`;
    const input: EnqueueInput = {
      id,
      kind,
      role: "writer",
      title: `Job ${serial}`,
      prompt: promptOf(kind, id, serial, report),
      task: ["Write the report."],
      writes: [{ path: report, shape: "The report" }],
      origin: "operator",
      // The pipeline queues a tick for a stage of its run.
      ...(kind === "tick" ? { runId: RUN, stage: "draft", origin: "pipeline" as const } : {}),
      ...overrides,
    };
    if (input.runId !== null && input.runId !== undefined) seedRun(world, input.runId);
    return queue.enqueue(input);
  };
  const file = (path: string): string => join(world.root, ...path.split("/"));
  return {
    world,
    queue,
    clock: world.clock,
    t0: world.clock.now(),
    stops,
    task: (overrides) => make("task", overrides),
    tick: (overrides) => make("tick", overrides),
    report: (job) => job.writes[0],
    file,
    write: (job, text = "# A report\n\nAll is well.\n") => {
      const path = file(job.writes[0]);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, "utf8");
    },
    attempts: () => query(world.ctx.ledger, "SELECT * FROM job_attempts ORDER BY jobId, attempt"),
    kinds: () => recentEvents(world.ctx.ledger, 500).map((one) => one.kind).reverse(),
    messages: () => recentEvents(world.ctx.ledger, 500).map((one) => one.message).reverse(),
  };
}

/** A sleep for a test: short by the clock of a person, and never without a turn of the event loop. */
export function quick(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2)));
}

/** The most a test waits for a transport to stop: a child ends in far less. */
const STOP_LIMIT_MS = 5000;

/** Stops a transport, and fails the test when its stop has not resolved in time: waited in for with no end, it would hold the whole suite until a hand stops it. */
export function stopped(handle: Pick<TransportHandle, "stop">): Promise<void> {
  let guard: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    guard = setTimeout(() => reject(new Error("the transport did not stop: its stop() has not resolved within five seconds, and a child of it may run still")), STOP_LIMIT_MS);
  });
  return Promise.race([handle.stop(), late]).finally(() => clearTimeout(guard));
}

/** Lets the event loop turn a few times, for what was begun to be done. */
export async function turns(count = 3): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise<void>((done) => setImmediate(done));
}

/** A transport as a test started it: its handle, what it was told to start, and what it said. */
export interface Started {
  handle: TransportHandle;
  spawn: FakeSpawn;
  lines: string[];
}

/** Starts the headless transport "cli" on the queue of the rig with the fake spawner. It is stopped before the world closes, whatever became of the test. */
export function start(r: Rig, config: Partial<HeadlessConfig> = {}, deps: Partial<TransportDeps> = {}): Started {
  const spawn = fakeSpawner();
  const lines: string[] = [];
  const definition = createHeadlessTransport({ id: "cli", title: "Worker program", command: COMMAND, concurrency: 1, cwd: ".", env: {}, ...config });
  const handle = definition.start({
    ctx: r.world.ctx,
    queue: r.queue,
    spawn,
    lookMs: 5,
    sleep: quick,
    log: (line) => {
      lines.push(line);
    },
    ...deps,
  });
  r.stops.push(handle);
  return { handle, spawn, lines };
}

/** The file the transport wrote the prompt of an attempt to: `{paths.prompts}/{jobId}-{attempt}.txt`. */
export function promptFile(r: Rig, job: Job, attempt = 1): string {
  return join(r.world.paths.prompts, `${job.id}-${attempt}.txt`);
}

/** What the transport wrote for an attempt: the whole prompt, and nothing else. */
export function promptWritten(r: Rig, job: Job, attempt = 1): string {
  return readFileSync(promptFile(r, job, attempt), "utf8");
}

/** The same company, seen through a clock that counts. The transport reads the clock once a look (headless.ts), so the count says how many looks were made; a lease or an end of an attempt reads it once more. */
export function countingLooks(r: Rig): { ctx: Ctx; looks(): number } {
  let looks = 0;
  return {
    ctx: { ...r.world.ctx, clock: (): number => {
      looks += 1;
      return r.world.ctx.clock();
    } },
    looks: () => looks,
  };
}

/** The id of the job a start was given: what came after `--job`. */
export const jobStarted = (args: readonly string[]): string => args[args.indexOf("--job") + 1] ?? "";

/** How long a lease lasts with the settings as they are (§6.2.5). */
export const LEASE = 30 * MINUTE;
/** What ends the attempt of a job the server stopped during: a lease an earlier process left, or a stop that came while the child ran. */
export const STOPPED = "the server stopped during the job";

/** The job a start was made for, as the ledger has it now. */
export const startedJob = (r: Rig, start: Start): Job | undefined => r.queue.get(jobStarted(start.args));

/** The fake program from now on: it writes the report of its job and ends with 0, as the shared fake worker does. */
export function writesAndEnds(r: Rig, spawn: FakeSpawn): void {
  spawn.onSpawn = (start) => {
    const job = startedJob(r, start);
    if (job !== undefined) r.write(job);
    start.child.exit(0);
  };
}

/** Waits until the transport said a line that holds `words`: the end of an attempt, as it tells of it. */
export function said(it: Started, words: string): Promise<void> {
  return until(() => it.lines.some((line) => line.includes(words)), `the transport to say "${words}"`);
}
