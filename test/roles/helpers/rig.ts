// A company of the test's own for the roles: three roles in a temporary folder, the queue with the
// report protocol as its accept step, and the timers. Nothing here reaches the machine: no model, no
// network, and the clock is the test's.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { recentEvents } from "../../../src/core/index.ts";
import { createQueue } from "../../../src/jobs/index.ts";
import type { AcceptStep, Job, Queue, QueueOptions } from "../../../src/jobs/index.ts";
import { createReportHandlers, createRoles, createTask, reportProtocol, roleTimers } from "../../../src/roles/index.ts";
import type { ReportHandlerRegistry, Roles, TaskInput, TickSpec } from "../../../src/roles/index.ts";
import { createTimers } from "../../../src/timers/index.ts";
import type { TimerDefinition, Timers } from "../../../src/timers/index.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** The name of the company of every test: what the opening line of a prompt shows. */
export const COMPANY = "Test desk";

const CHARTER = "company/roles/researcher/charter.md";
const EDITOR_CHARTER = "company/roles/editor/charter.md";

/** Three roles, as `roles.json` writes them: one that writes a report a day, a manager that was granted the third, and one without a charter. */
export function rolesFile(): { roles: Record<string, unknown>[] } {
  return {
    roles: [
      {
        id: "researcher",
        name: "Researcher",
        purpose: "Reads the sources and writes the report.",
        charter: CHARTER,
        defaultTask: ["Read what your previous report left open and write today's report."],
        writes: [{ path: "company/reports/researcher/<day>-<job>.md", shape: "A report: findings with their sources, open questions" }],
        commands: [],
        rules: ["Never give a number without its source."],
        manages: [],
        scheduleDefault: { kind: "daily", time: "09:00" },
      },
      {
        id: "editor",
        name: "Editor",
        purpose: "Judges a draft and hands the rewrite to a writer.",
        charter: EDITOR_CHARTER,
        // Empty: every task of the editor is given its text.
        defaultTask: [],
        writes: [
          { path: "company/reports/editor/<job>.md", shape: "A verdict" },
          { path: "company/notes/<job>.txt", shape: "The notes" },
        ],
        commands: ["node --version"],
        rules: ["Judge, never rewrite."],
        manages: ["writer"],
        scheduleDefault: { kind: "interval", everyMinutes: 60 },
      },
      {
        id: "writer",
        name: "Writer",
        purpose: "Rewrites a draft.",
        charter: null,
        defaultTask: ["Rewrite the draft the editor named."],
        writes: [{ path: "company/reports/writer/<role>-<job>.md", shape: "The rewritten draft" }],
        commands: [],
        rules: [],
        manages: [],
        scheduleDefault: { kind: "weekly", time: "10:30", weekday: 1 },
      },
    ],
  };
}

export const CHARTERS = {
  [CHARTER]: "# Researcher\n\nRead the sources under company/sources, and say where every number comes from.\n",
  [EDITOR_CHARTER]: "# Editor\n\nJudge a draft by its evidence.\n",
};

/** A job stage as `pipeline.json` writes it, for the prompt of a tick. */
export function tickSpec(change: Partial<TickSpec> = {}): TickSpec {
  return {
    stage: "verdict",
    title: "Judge the draft",
    authority: "propose",
    task: ["Judge the draft.", "Say which claim is weakest."],
    reads: ["company/runs/<run>/draft.md"],
    notReads: ["company/state: the ledger says nothing a verdict needs"],
    writes: [{ path: "company/runs/<run>/verdict.json", shape: "The verdict" }],
    commands: ["node --check company/runs/<run>/verdict.json"],
    rules: ["A verdict names its evidence."],
    ...change,
  };
}

export interface Rig {
  world: World;
  queue: Queue;
  handlers: ReportHandlerRegistry;
  timers: Timers;
  roles: Roles;
  /** The moment the rig was made: the clock has not moved yet. */
  t0: number;
  /** A task of the role (the researcher unless said), queued by the operator. */
  task(role?: string, input?: Partial<TaskInput>): Job;
  /** The first file a job writes: its report, relative to the root. */
  report(job: Job): string;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Leases the job to a worker (ann unless said) and writes its report: it is ready to be reported. */
  hold(job: Job, text?: string, worker?: string): Promise<Job>;
  /** Queues a task of the role, reports it and waits for it to be done. Gives the job that is done. */
  finished(role?: string, text?: string): Promise<Job>;
  /** The messages of the event log, oldest first. */
  messages(): string[];
  /** The role timers of the file as they are, registered on the timers of the rig. */
  registerTimers(): TimerDefinition[];
}

export interface RigOptions {
  world?: WorldOptions;
  queue?: QueueOptions;
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  const world = makeWorld({
    ...options.world,
    company: { name: COMPANY, ...options.world?.company },
    // A test that gives no roles has no file of them.
    roles: options.world && "roles" in options.world ? options.world.roles : rolesFile(),
    files: { ...CHARTERS, ...options.world?.files },
  });
  t.after(() => world.close());
  const roles = createRoles(world.ctx);
  const handlers = createReportHandlers();
  // The queue takes its accept steps when it is made, and the protocol needs the queue: the list is given first, and filled once the queue is there.
  const acceptSteps: AcceptStep[] = [];
  const queue = createQueue(world.ctx, { ...options.queue, acceptSteps });
  acceptSteps.push(reportProtocol(handlers, queue));
  const timers = createTimers(world.ctx);

  const file = (path: string): string => join(world.root, ...path.split("/"));
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(file(path)), { recursive: true });
    writeFileSync(file(path), text, "utf8");
  };
  const reportOf = (job: Job): string => job.writes[0];
  const hold = async (job: Job, text = "# A report\n\nAll is well.\n", worker = "ann"): Promise<Job> => {
    write(reportOf(job), text);
    return queue.lease(job.id, worker);
  };
  return {
    world,
    queue,
    handlers,
    timers,
    roles,
    t0: world.clock.now(),
    task: (role = "researcher", input = {}) => createTask(world.ctx, queue, { role, origin: "operator", ...input }),
    report: reportOf,
    file,
    hold,
    finished: async (role = "researcher", text?: string) => {
      const job = createTask(world.ctx, queue, { role, origin: "operator" });
      await hold(job, text);
      return queue.complete(job.id, reportOf(job));
    },
    messages: () => recentEvents(world.ctx.ledger, 500).map((one) => one.message).reverse(),
    registerTimers: () => {
      const definitions = roleTimers(world.ctx, roles, queue);
      for (const definition of definitions) timers.register(definition);
      return definitions;
    },
  };
}

/** The local day of a moment, `YYYY-MM-DD`, from the calendar of the machine's zone: what a test compares a day of the fake clock with (§2.4). */
export function dayOf(ms: number): string {
  const date = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The prompt cut into its sections: the blocks between two empty lines. */
export function sections(prompt: string): string[] {
  return prompt.slice(0, -1).split("\n\n");
}

/** The lines of one section of a prompt: the block that begins with the heading, without the heading. Undefined when there is none. */
export function section(prompt: string, heading: string): string[] | undefined {
  const found = sections(prompt).find((block) => block.split("\n")[0] === heading);
  return found === undefined ? undefined : found.split("\n").slice(1);
}
