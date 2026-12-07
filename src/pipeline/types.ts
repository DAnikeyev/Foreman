import type { ChildProcess } from "node:child_process";
import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { RoleWrite } from "../roles/index.ts";

export type RunStatus = "queued" | "running" | "waiting" | "done" | "failed" | "rejected" | "cancelled";
export type RunOrigin = "operator" | "timer";
export type StageKind = "job" | "step" | "operator";
export type StageStatus = "pending" | "running" | "waiting" | "done" | "failed" | "rejected" | "skipped" | "cancelled";

export interface Run {
  id: string;
  pipeline: string;
  status: RunStatus;
  origin: RunOrigin;
  createdAt: string;
  /** Set when the run is first claimed. */
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  /** The pid of the process that follows the run; null when it does not run. */
  owner: number | null;
  heartbeatAt: string | null;
  /** The to-do a waiting run waits for. */
  waitingFor: string | null;
}

export interface Stage {
  runId: string;
  name: string;
  title: string;
  position: number;
  kind: StageKind;
  status: StageStatus;
  attempts: number;
  /** Of a step. */
  limitMinutes: number | null;
  /** The time a step ran, over its attempts. */
  activeMs: number;
  /** The time the stage waited for a tick. */
  waitedMs: number;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  /** The last 400 lines, joined with a line break. */
  log: string;
  /** The tick of a job stage; the to-do of an operator stage. */
  jobId: string | null;
}

export interface RunView extends Run {
  stages: StageView[];
}

/** `ms` is the time of the last attempt: `endedAt` less `startedAt`, or now less `startedAt` while the stage runs. Null when the stage never started. */
export interface StageView extends Omit<Stage, "log"> {
  logLines: string[];
  ms: number | null;
}

export interface JobStageDef {
  name: string;
  title: string;
  kind: "job";
  role: string;
  authority: "apply" | "propose";
  task: string[];
  reads: string[];
  notReads: string[];
  /** The placeholders of §6.5.4, `<run>` allowed. */
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
}
export interface StepStageDef {
  name: string;
  title: string;
  kind: "step";
  uses: string;
  limitMinutes: number;
}
export interface OperatorStageDef {
  name: string;
  title: string;
  kind: "operator";
}
export type StageDef = JobStageDef | StepStageDef | OperatorStageDef;

export interface PipelineDef {
  id: string;
  title: string;
  stages: StageDef[];
}

export type StageHaltReason = "cancel" | "stop" | "timeout";

export interface RunCommandResult {
  /** Null when the child was stopped. */
  code: number | null;
  ms: number;
  stdoutTail: string;
  stderrTail: string;
}

export interface RunCommandOptions {
  cwd: string;
  /** `process.env` unless given. */
  env?: NodeJS.ProcessEnv;
  /** How many last lines of each stream are kept; 20 unless given. */
  tail?: number;
  /** node:child_process `spawn` unless a test gives a fake. The child is started with `windowsHide: true` and no shell. */
  spawn?: CommandSpawner;
}

/** What `runCommand` starts a child with: the signature of node:child_process `spawn` as it uses it. `runCommand` passes `windowsHide: true` and `shell: false` itself, so a fake sees them. */
export type CommandSpawner = (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: true; shell: false }) => ChildProcess;

export interface StageControl {
  /** Throws `StageHalt` when a halt was asked, or when the limit of the step is exceeded. */
  check(): void;
  readonly stopping: boolean;
  halt(reason: StageHaltReason, message: string): void;
  /** Registers a child, so that a halt stops it by its handle. */
  child(child: ChildProcess): void;
  /** A sleep that ends early when a halt is asked. Throws `StageHalt`. */
  sleep(ms: number): Promise<void>;
}

export interface StepContext {
  ctx: Ctx;
  run: Run;
  stage: Stage;
  /** A line for the stage's log. */
  log(line: string): void;
  control: StageControl;
}

/** What a module registers: §6.3.11. */
export interface StageDefinition {
  /** "{module id}:{name}". */
  id: string;
  title: string;
  /** "internal" when it changes nothing outside the company folder; "external" when it does. */
  effect: "internal" | "external";
  run(ctx: StepContext): Promise<void> | void;
}

export interface HookContext {
  ctx: Ctx;
  run: Run;
}
export interface StageHookContext extends HookContext {
  stage: Stage;
}
/** §6.3.12: called by the engine from the event log, after the ledger write; one that throws changes nothing. */
export interface PipelineHooks {
  runStarted?(hook: HookContext): Promise<void> | void;
  stageStarted?(hook: StageHookContext): Promise<void> | void;
  stageEnded?(hook: StageHookContext): Promise<void> | void;
  runEnded?(hook: HookContext): Promise<void> | void;
}

export interface StepRegistry {
  /** Throws ConfigError for an id twice. */
  add(definition: StageDefinition): void;
  get(id: string): StageDefinition | undefined;
  ids(): string[];
}

/** Hooks with the id of the module that registered them; "app" for the composition root (§6.3.12). */
export interface OwnedHooks {
  owner: string;
  hooks: PipelineHooks;
}

export interface HookRegistry {
  /** In the order of registration. */
  add(owner: string, hooks: PipelineHooks): void;
  list(): OwnedHooks[];
}

export interface EngineOptions {
  queue: Queue;
  steps: StepRegistry;
  hooks: HookRegistry;
  /** 1000 unless given. */
  lookMs?: number;
  /** 10000 unless given. */
  heartbeatMs?: number;
  /** 600000 unless given. */
  staleMs?: number;
  pid?: number;
  /** Whether a pid is alive: `process.kill(pid, 0)` unless given. A test gives a fake. */
  alive?: (pid: number) => boolean;
  /** The engine's log; stderr unless given. */
  log?: (line: string) => void;
}

export interface Engine {
  /** Takes up what an earlier process left (R10), begins to follow runs, and resolves when the first look is done. Every later look at which it follows no run makes R10 again (§6.3.5). */
  start(): Promise<void>;
  /** A graceful stop (§6.3.5): resolves when no step runs here, or when 5 s have passed. A step that was told to stop and goes on keeps nobody waiting: its child is stopped by its handle all the same. */
  stop(): Promise<void>;
  /** Makes the next look come at once. */
  wake(): void;
  /** The runs this process follows: at most one. */
  following(): string[];
  /** Called after a change of a run or of a stage that succeeded in this process. A heartbeat and a line of the log are not a change: it is not called for them. Returns what removes the listener. */
  onChange(listener: () => void): () => void;
}
