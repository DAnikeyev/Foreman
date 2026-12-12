import type { Ctx } from "../core/index.ts";
import type { Job, JobView, TodoInput } from "../jobs/index.ts";
import type { TimerRow, TimerSpec } from "../timers/index.ts";

export interface RoleWrite {
  /** Relative to the root, forward slashes; may hold `<day>`, `<job>` and `<role>` (§6.5.4). */
  path: string;
  shape: string;
}

export interface Role {
  id: string;
  name: string;
  purpose: string;
  /** Relative to the root. Null when the role has none. */
  charter: string | null;
  /** Empty: every task of the role is given its text. */
  defaultTask: string[];
  /** The report first. */
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
  /** The roles the operator granted to this one (§6.10). */
  manages: string[];
  scheduleDefault: TimerSpec;
  /** The transport the role names for its jobs (§6.12): the bridge, or the id of an entry of `transports.json`. Absent: the one in force serves the role. */
  transport?: string;
}

export interface Roles {
  /** Throws ConfigError when the file is wrong; an empty list when there is none. */
  list(): Role[];
  /** Throws Refusal (404): `no role "{id}": the roles are {list or "none"}`. */
  get(id: string): Role;
  /** Empty for a role nobody knows. */
  manages(managerId: string): string[];
  /** The roles that were granted this one. */
  managedBy(roleId: string): string[];
}

export type Authority = "apply" | "propose";

export interface TaskInput {
  role: string;
  /** The text of the task: its lines separated by line breaks, which §6.6.7 counts. The role's `defaultTask` when left out. */
  task?: string;
  title?: string;
  origin: "timer" | "operator" | "role" | "report";
  /** For a delegation (§6.10). */
  parent?: string;
  as?: string;
}

/** What a `job` stage of `pipeline.json` says (§6.5.5). */
export interface TickSpec {
  stage: string;
  title: string;
  authority: Authority;
  task: string[];
  reads: string[];
  notReads: string[];
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
}

export interface BuiltPrompt {
  prompt: string;
  /** The paths of `writes`, their placeholders filled. */
  writes: string[];
}

export interface ReportSection {
  job: Job;
  heading: string;
  /** After the heading, up to the next heading of any level, without empty lines at both ends. */
  lines: string[];
  text: string;
}

export interface ReportTools {
  ctx: Ctx;
  openTodo(input: TodoInput): Job;
  /** A task of a role, queued now, of origin "report": never a delegation (§6.9). */
  createTask(input: FollowUpInput): Job;
  /** `Queue.park` on a task. Throws its refusals (§6.2.10). */
  park(id: string): Job;
}

/** What a report handler may queue: the origin, the parent and the worker are not its to give. */
export type FollowUpInput = Omit<TaskInput, "origin" | "parent" | "as">;

export interface ReportSectionHandler {
  /** The text of an ATX heading, in any case. */
  heading: string;
  /** Synchronous, inside the transaction that accepts the report. Throws Refusal to refuse the report. */
  handle(section: ReportSection, tools: ReportTools): void;
}

export interface ReportHandlerRegistry {
  /** Throws ConfigError for a heading twice. */
  register(handler: ReportSectionHandler): void;
  headings(): string[];
}

/** A role as the page and the commands list it. */
export interface RoleView {
  id: string;
  name: string;
  purpose: string;
  charter: string | null;
  defaultTask: string[];
  manages: string[];
  managedBy: string[];
  /** Null when the role has no timer (it is not registered yet). */
  schedule: TimerRow | null;
  /** The transport the role names for its jobs (§6.12); null when it names none, and the one in force serves it. */
  transport: string | null;
  /** The tasks of the role that are queued, leased or parked. */
  queued: number;
  /** The newest task of the role, whatever its status. */
  lastTask: JobView | null;
}
