// pipeline.json: the pipelines of the company and what each stage does. The kernel knows no stage:
// every pipeline, its stages and their fields come from this file, which is read again at every use
// (§6.5.1). What is wrong is refused by a message that names the pipeline, the stage and what to give,
// before a run waits for it.
//
// One rule needs the registered steps: a step that acts outside the company folder needs an operator
// stage before it. Only the server has the steps, so the rule is checked here when they are given, and
// by nobody else (§6.3.11, D67).
import { existsSync } from "node:fs";
import { ConfigError, isPlainRelative, isRecord, readJsonFile, Refusal, samePath } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { createRoles } from "../roles/index.ts";
import type { JobStageDef, PipelineDef, StageDef, StepRegistry, StepStageDef } from "./types.ts";
import type { Run, Stage } from "./types.ts";

/** Where the file is, as a message names it: relative to the root (§6.5.2). */
export const FILE = "company/config/pipeline.json";
const ID = /^[a-z][a-z0-9-]*$/;
const PIPELINE_FIELDS = ["id", "title", "stages"];
/** The fields of each kind of stage, after the three every stage has (§6.5.5). */
const FIELDS = {
  job: ["role", "authority", "task", "reads", "notReads", "writes", "commands", "rules"],
  step: ["uses", "limitMinutes"],
  operator: [],
} as const;
/** The most of each list of a stage (§6.6.7). */
const MOST = { taskLines: 80, reads: 40, notReads: 20, writes: 20, rules: 30, commands: 30 } as const;
const MINUTES = 1440;
/** What stands between angle brackets in a path: a placeholder, or a word nobody fills. */
const BRACKETED = /<([^<>]*)>/g;
/** The placeholders a line of text may never hold: they are filled in a path, and nowhere else (§6.5.4). */
const IN_A_LINE = /<(day|job|role|run)>/;
/** The placeholders a path of this file may hold: `<run>` is allowed here, where a run is. */
const IN_A_PATH: readonly string[] = ["day", "job", "role", "run"];

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. The same lines as core's `shown`, which core's index does not export, and an area reaches core only through its index. */
function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function refuse(where: string, what: string, got: unknown): never {
  throw new ConfigError(`${FILE}: ${where}: ${what} (got ${shown(got)})`);
}

/** A field that is needed, named at its place (`pipelines[0].stages[0].role is needed`, §6.5.2). A field left out is `undefined`; a `null` is given, and is wrong. */
function given(entry: Record<string, unknown>, where: string, field: string): unknown {
  if (entry[field] === undefined) throw new ConfigError(`${FILE}: ${where}.${field} is needed`);
  return entry[field];
}

/** A field that is needed and must hold something: an empty list is as no list (§6.5.5). */
function holding(entry: Record<string, unknown>, where: string, field: string): unknown {
  const value = given(entry, where, field);
  if (Array.isArray(value) && value.length === 0) throw new ConfigError(`${FILE}: ${where}.${field} is needed`);
  return value;
}

/** A text that says something: it is kept trimmed. */
function text(where: string, value: unknown, what: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") return refuse(where, what, value);
  return trimmed;
}

/** One line of text. A placeholder of the paths is refused in it: it is never filled, and nobody should wait for it. */
function plainLine(where: string, value: unknown, what: string): string {
  const line = text(where, value, what);
  const found = IN_A_LINE.exec(line);
  if (found !== null) {
    throw new ConfigError(`${FILE}: ${where}: ${found[0]} is filled in a path, never in a line of text: name the file in writes or in reads`);
  }
  return line;
}

/** A list of lines of text: none empty, none holding a placeholder, and at most `most`. The lines come back as they were written. */
function linesOf(where: string, value: unknown, what: string, most: number): string[] {
  if (!Array.isArray(value)) return refuse(where, what, value);
  if (value.length > most) throw new ConfigError(`${FILE}: ${where}: ${value.length} lines; the most is ${most}`);
  return value.map((one: unknown, index: number) => plainLine(`${where}[${index}]`, one, "must be a non-empty text"));
}

/** A path of a config file (§6.5.2). Here it may hold the four placeholders, and no other word between brackets. */
function pathOf(where: string, value: unknown): string {
  if (typeof value !== "string" || !isPlainRelative(value)) {
    return refuse(where, "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive", value);
  }
  for (const match of value.matchAll(BRACKETED)) {
    if (!IN_A_PATH.includes(match[1])) {
      throw new ConfigError(`${FILE}: ${where}: "${match[0]}" is not a placeholder: a path may hold <day>, <job>, <role> and <run> (got ${shown(value)})`);
    }
  }
  return value;
}

/** A list of paths, at most `most`. */
function pathsOf(where: string, value: unknown, most: number): string[] {
  if (!Array.isArray(value)) return refuse(where, `must be an array of at most ${most} paths`, value);
  if (value.length > most) throw new ConfigError(`${FILE}: ${where}: ${value.length} lines; the most is ${most}`);
  return value.map((one: unknown, index: number) => pathOf(`${where}[${index}]`, one));
}

/** The files a `job` stage writes, the report first. The standing instructions are never one of them (§6.5.7). */
function readWrites(ctx: Ctx, where: string, value: unknown): JobStageDef["writes"] {
  if (!Array.isArray(value) || value.length === 0) {
    return refuse(where, `must be an array of 1 to ${MOST.writes} entries of { path, shape }, the report first`, value);
  }
  if (value.length > MOST.writes) throw new ConfigError(`${FILE}: ${where}: ${value.length} lines; the most is ${MOST.writes}`);
  return value.map((one: unknown, index: number) => {
    const at = `${where}[${index}]`;
    if (!isRecord(one)) return refuse(at, "must be an object with a path and a shape", one);
    for (const key of Object.keys(one)) {
      if (key !== "path" && key !== "shape") throw new ConfigError(`${FILE}: ${at}: unknown field "${key}": the fields are path, shape`);
    }
    if (one.path === undefined) throw new ConfigError(`${FILE}: ${at}.path is needed`);
    if (one.shape === undefined) throw new ConfigError(`${FILE}: ${at}.shape is needed`);
    const path = pathOf(`${at}.path`, one.path);
    if (samePath(path, ctx.company.paths.instructions)) {
      throw new ConfigError(`${FILE}: ${at}.path: the standing instructions are the operator's: no job writes them`);
    }
    return { path, shape: plainLine(`${at}.shape`, one.shape, "must say in words what the file holds") };
  });
}

// ---- a stage and a pipeline ----

type Base = { name: string; title: string };

function readJobStage(ctx: Ctx, entry: Record<string, unknown>, where: string, base: Base): JobStageDef {
  const role = text(`${where}.role`, given(entry, where, "role"), "must be a non-empty text");
  // What a stage may leave out, and what each is then (§6.5.5, D88).
  const authority = entry.authority === undefined ? "propose" : entry.authority;
  if (authority !== "apply" && authority !== "propose") return refuse(`${where}.authority`, 'must be "apply" or "propose"', entry.authority);
  const task = linesOf(
    `${where}.task`,
    holding(entry, where, "task"),
    `must be an array of 1 to ${MOST.taskLines} lines, none empty`,
    MOST.taskLines,
  );
  // The cap of the text of a task, said where the file says it (§6.6.7): the tick's prompt is built from these lines.
  const chars = task.join("\n").length;
  if (chars > ctx.company.limits.taskChars) {
    throw new ConfigError(
      `${FILE}: ${where}.task: the task text is ${chars} characters in ${task.length} lines; the most is ${ctx.company.limits.taskChars} characters in ${MOST.taskLines} lines: split it into tasks`,
    );
  }
  const list = (field: "notReads" | "commands" | "rules"): string[] =>
    entry[field] === undefined ? [] : linesOf(`${where}.${field}`, entry[field], `must be an array of at most ${MOST[field]} lines, none empty`, MOST[field]);
  return {
    ...base,
    kind: "job",
    role,
    authority,
    task,
    reads: entry.reads === undefined ? [] : pathsOf(`${where}.reads`, entry.reads, MOST.reads),
    notReads: list("notReads"),
    writes: readWrites(ctx, `${where}.writes`, holding(entry, where, "writes")),
    commands: list("commands"),
    rules: list("rules"),
  };
}

function readStepStage(entry: Record<string, unknown>, where: string, base: Base): StepStageDef {
  const uses = text(`${where}.uses`, given(entry, where, "uses"), "must be a non-empty text");
  const limitMinutes = given(entry, where, "limitMinutes");
  if (typeof limitMinutes !== "number" || !Number.isInteger(limitMinutes) || limitMinutes < 1 || limitMinutes > MINUTES) {
    return refuse(`${where}.limitMinutes`, `must be a whole number from 1 to ${MINUTES}`, limitMinutes);
  }
  return { ...base, kind: "step", uses, limitMinutes };
}

function readStage(ctx: Ctx, one: unknown, pipeline: string, where: string, names: Set<string>): StageDef {
  if (!isRecord(one)) return refuse(where, "must be an object with name, title, kind and the fields of its kind", one);
  const rawKind = given(one, where, "kind");
  const kind = rawKind === "job" || rawKind === "step" || rawKind === "operator" ? rawKind : undefined;
  if (kind === undefined) return refuse(`${where}.kind`, 'must be "job", "step" or "operator"', rawKind);
  // A field of another kind is a field nobody knows here: the list is the kind's own.
  const fields = ["name", "title", "kind", ...FIELDS[kind]];
  for (const key of Object.keys(one)) {
    if (!fields.includes(key)) {
      throw new ConfigError(`${FILE}: ${where}: unknown field "${key}": the fields of ${kind === "operator" ? "an" : "a"} ${kind} stage are ${fields.join(", ")}`);
    }
  }
  const name = given(one, where, "name");
  if (typeof name !== "string" || !ID.test(name)) return refuse(`${where}.name`, "must be lower-case letters, digits or dashes, and begin with a letter", name);
  if (names.has(name)) throw new ConfigError(`${FILE}: ${where}.name: "${name}" is in the pipeline "${pipeline}" twice`);
  names.add(name);
  const base: Base = { name, title: plainLine(`${where}.title`, given(one, where, "title"), "must be a non-empty text") };
  if (kind === "operator") return { ...base, kind };
  return kind === "step" ? readStepStage(one, where, base) : readJobStage(ctx, one, where, base);
}

function readPipeline(ctx: Ctx, one: unknown, index: number, ids: Set<string>): PipelineDef {
  const where = `pipelines[${index}]`;
  if (!isRecord(one)) return refuse(where, "must be an object with id, title and stages", one);
  for (const key of Object.keys(one)) {
    if (!PIPELINE_FIELDS.includes(key)) throw new ConfigError(`${FILE}: ${where}: unknown field "${key}": the fields are ${PIPELINE_FIELDS.join(", ")}`);
  }
  const id = given(one, where, "id");
  if (typeof id !== "string" || !ID.test(id)) return refuse(`${where}.id`, "must be lower-case letters, digits or dashes, and begin with a letter", id);
  if (ids.has(id)) throw new ConfigError(`${FILE}: ${where}.id: "${id}" is in the file twice`);
  ids.add(id);
  const title = plainLine(`${where}.title`, given(one, where, "title"), "must be a non-empty text");
  const stages = given(one, where, "stages");
  if (!Array.isArray(stages)) return refuse(`${where}.stages`, "must be an array of at least one stage, in the order they run", stages);
  if (stages.length === 0) throw new ConfigError(`${FILE}: ${where}.stages: the pipeline needs at least one stage`);
  // A stage name is unique in its pipeline: it is what a run's stage row and a tick are known by.
  const names = new Set<string>();
  return { id, title, stages: stages.map((stage: unknown, at: number) => readStage(ctx, stage, id, `${where}.stages[${at}]`, names)) };
}

/** §6.3.11: a step that acts outside the company folder may run only in a pipeline that has an `operator` stage before it. Throws for the pipeline at `index` of the file. */
function checkEffects(pipeline: PipelineDef, index: number, steps: StepRegistry): void {
  let gate = false;
  pipeline.stages.forEach((stage, at) => {
    if (stage.kind === "operator") gate = true;
    else if (stage.kind === "step" && !gate && steps.get(stage.uses)?.effect === "external") {
      throw new ConfigError(
        `${FILE}: pipelines[${index}].stages[${at}]: the step "${stage.uses}" acts outside the company folder, so an operator stage must come before it`,
      );
    }
  });
}

/** Throws ConfigError. The rule of the external steps (§6.3.11) is checked only when `steps` is given. */
export function loadPipelines(ctx: Ctx, steps?: StepRegistry): PipelineDef[] {
  const raw = readJsonFile(ctx.paths.pipelines, FILE);
  if (!isRecord(raw)) throw new ConfigError(`${FILE}: the file must hold a JSON object (got ${shown(raw)})`);
  for (const key of Object.keys(raw)) {
    if (key !== "pipelines") throw new ConfigError(`${FILE}: unknown field "${key}": the fields are pipelines`);
  }
  // A file that is not there is an empty one (§6.5.1). A file that is there says where its pipelines are.
  if (raw.pipelines === undefined) {
    if (!existsSync(ctx.paths.pipelines)) return [];
    throw new ConfigError(`${FILE}: pipelines is needed`);
  }
  if (!Array.isArray(raw.pipelines)) {
    throw new ConfigError(`${FILE}: pipelines must be an array, one pipeline per entry (got ${shown(raw.pipelines)})`);
  }
  if (raw.pipelines.length === 0) throw new ConfigError(`${FILE}: pipelines must hold at least one pipeline`);
  const ids = new Set<string>();
  const pipelines = raw.pipelines.map((one: unknown, index: number) => readPipeline(ctx, one, index, ids));
  if (steps !== undefined) pipelines.forEach((pipeline, index) => checkEffects(pipeline, index, steps));
  return pipelines;
}

// ---- what a run asks of the file ----

/** The pipeline `id` names, the first of the file when none is named. Throws Refusal (404). */
export function pipelineNamed(pipelines: PipelineDef[], id: string | undefined): PipelineDef {
  const found = id === undefined ? pipelines[0] : pipelines.find((one) => one.id === id);
  if (found !== undefined) return found;
  const list = pipelines.length === 0 ? "none" : pipelines.map((one) => one.id).join(", ");
  // A routine with no pipeline of its own starts the first of the file: a file with none has nothing to start.
  throw new Refusal(404, id === undefined ? `there is no pipeline to start: ${FILE} holds none` : `no pipeline "${id}": the pipelines are ${list}`);
}

/** Every `job` stage of the pipeline names a role of roles.json. Throws Refusal (400), and the ConfigError of that file. */
export function checkRoles(ctx: Ctx, pipeline: PipelineDef): void {
  const roles = createRoles(ctx).list();
  for (const stage of pipeline.stages) {
    if (stage.kind === "job" && !roles.some((role) => role.id === stage.role)) {
      throw new Refusal(400, `pipeline ${pipeline.id}, stage ${stage.name}: there is no role "${stage.role}" in company/config/roles.json`);
    }
  }
}

/**
 * What the engine checks of a run's pipeline before it claims the run (§6.3.11): the file as it is
 * now, with the registered steps. Throws ConfigError and Refusal.
 *
 * The rule of the external steps is made for the pipeline of the run alone: a step that was turned
 * external stops the runs of the pipelines it is in, and no other (§6.3.11). A file that is wrong
 * otherwise is refused for every run, as it is for `startRun`.
 */
export function checkedPipeline(ctx: Ctx, id: string, steps: StepRegistry | undefined): PipelineDef {
  const pipelines = loadPipelines(ctx);
  const pipeline = pipelineNamed(pipelines, id);
  checkRoles(ctx, pipeline);
  if (steps !== undefined) checkEffects(pipeline, pipelines.indexOf(pipeline), steps);
  return pipeline;
}

/** A run's stage as the file has it now, and where it stands in the file. The file is read at every use, so a stage the file lost cannot start. */
export function definitionAt(ctx: Ctx, run: Run, stage: Stage): { def: StageDef; where: string } {
  const pipelines = loadPipelines(ctx);
  const pipeline = pipelineNamed(pipelines, run.pipeline);
  const i = pipelines.indexOf(pipeline);
  const j = pipeline.stages.findIndex((one) => one.name === stage.name);
  const def = j === -1 ? undefined : pipeline.stages[j];
  if (def === undefined || def.kind !== stage.kind) {
    throw new Error(
      `pipeline "${run.pipeline}" has no stage "${stage.name}" of kind ${stage.kind} any more in ${FILE}: the file was changed after the run was queued. Put the stage back, or cancel the run`,
    );
  }
  return { def, where: `pipelines[${i}].stages[${j}]` };
}
