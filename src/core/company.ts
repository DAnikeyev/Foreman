// company.json: how this company is started on this machine. It is read when a process opens the
// company, and every field has a default, so the file may be absent. It says how the company is built.
// What the operator changes while it runs is kept in the ledger and has no field here (settings.ts):
// a setting is never written in two places that could come to disagree.
import { basename, join } from "node:path";
import { isRecord, placeholdersOf, readJsonFile, shown } from "./config.ts";
import { ConfigError } from "./errors.ts";
import { isPlainRelative } from "./paths.ts";
import type { CompanyConfig } from "./types.ts";

/** Where the file is, as a message names it: relative to the root. */
const FILE = "company/config/company.json";
const TOP = ["name", "tokenHeader", "ids", "cli", "commands", "server", "paths", "limits", "modules", "routine"];
const TOKEN_HEADER = /^X-[A-Za-z0-9-]+$/;
const ID_START = /^[A-Za-z0-9-]{1,6}$/;
const PATHS = ["state", "instructions", "automation"];
const LIMITS = ["promptChars", "taskChars", "reportBytes", "bodyBytes"];

/** §6.5.3, as it is when the file says nothing. */
const DEFAULTS = {
  tokenHeader: "X-Foreman-Token",
  ids: { run: "r-", job: "j-" },
  cli: "foreman",
  commands: {
    worker: "{cli} worker --as {worker}",
    next: "{cli} tick next --as {worker}",
    done: "{cli} tick done {job} --ok {file}",
    fail: '{cli} tick done {job} --fail "{reason}"',
    delegate: '{cli} task add {role} "{task}" --parent {job} --as {worker}',
  },
  server: { port: 8787 },
  paths: { state: "company/state", instructions: "company/config/instructions.md", automation: "company/config/automation.md" },
  limits: { promptChars: 16_000, taskChars: 6000, reportBytes: 1_048_576, bodyBytes: 65_536 },
};

/** The five command strings, and the placeholders each one cannot do its work without. */
const COMMANDS = [
  { name: "worker", needs: { worker: "the name of the worker" } },
  { name: "next", needs: { worker: "the name of the worker" } },
  { name: "done", needs: { job: "the id of the job", file: "the path of the file" } },
  { name: "fail", needs: { job: "the id of the job" } },
  { name: "delegate", needs: { role: "the id of the role", task: "the text of the task", job: "the id of the parent job", worker: "the name of the worker" } },
] as const;

function refuse(where: string, what: string, got: unknown): never {
  throw new ConfigError(`${where}: ${what} (got ${shown(got)})`);
}

/** A field left out has its default. A field given as null is not left out: it is wrong. */
function or(given: unknown, fallback: unknown): unknown {
  return given === undefined ? fallback : given;
}

/** A part of the file: an object, and no field in it that nobody knows. */
function part(where: string, value: unknown, known: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) return refuse(where, "must be an object", value);
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) throw new ConfigError(`${where}: unknown field "${key}": the fields are ${known.join(", ")}`);
  }
  return value;
}

function text(where: string, value: unknown, most?: number): string {
  const what = most === undefined ? "must be a non-empty text" : `must be a text of 1 to ${most} characters`;
  if (typeof value !== "string") return refuse(where, what, value);
  const trimmed = value.trim();
  if (trimmed === "" || (most !== undefined && trimmed.length > most)) return refuse(where, what, value);
  return trimmed;
}

function whole(where: string, value: unknown, least: number, most: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < least || value > most) {
    return refuse(where, `must be a whole number from ${least} to ${most}`, value);
  }
  return value;
}

function path(where: string, value: unknown): string {
  if (typeof value !== "string" || !isPlainRelative(value)) {
    return refuse(where, "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive", value);
  }
  return value;
}

function idStart(where: string, value: unknown): string {
  if (typeof value !== "string" || !ID_START.test(value)) {
    return refuse(where, "must be 1 to 6 characters, each a letter, a digit or a dash", value);
  }
  return value;
}

function listOfPaths(where: string, value: unknown): string[] {
  if (!Array.isArray(value)) return refuse(where, "must be a list of paths", value);
  return value.map((one: unknown, index: number) => path(`${where}[${index}]`, one));
}

/**
 * `commands.wake` (§6.12): a command line as `transports.json` writes one (§6.5.6), the program first
 * and its arguments after. Its shape is read here; that its program is no script of a shell and that
 * every word between braces is a placeholder are said where every command line is checked, by the
 * transports, when the wake is made. Throws ConfigError.
 */
function wakeCommand(where: string, value: unknown): string[] {
  if (!Array.isArray(value)) return refuse(where, "must be an array of strings, the program first and its arguments after", value);
  if (value.length === 0) return refuse(where, "must hold at least the program, and its arguments after", value);
  return value.map((one: unknown, index: number): string => {
    const at = `${where}[${index}]`;
    if (typeof one !== "string" || one.trim() === "") return refuse(at, "must be a non-empty text", one);
    return one;
  });
}

/** Reads company.json over the defaults of §6.5.3. Throws ConfigError. */
export function loadCompany(root: string): CompanyConfig {
  const raw = readJsonFile(join(root, FILE), FILE);
  if (!isRecord(raw)) throw new ConfigError(`${FILE}: the file must hold a JSON object (got ${shown(raw)})`);
  for (const key of Object.keys(raw)) {
    if (TOP.includes(key)) continue;
    // Said here, where an operator looks for the place of a setting: the ledger keeps it.
    throw new ConfigError(
      `${FILE}: unknown field "${key}": the fields are ${TOP.join(", ")}. What changes while the company runs is kept in the ledger and not in this file: change it with "settings set"`,
    );
  }

  const at = (field: string): string => `${FILE}: ${field}`;
  const rawIds = part(at("ids"), or(raw.ids, {}), ["run", "job"]);
  const run = idStart(at("ids.run"), or(rawIds.run, DEFAULTS.ids.run));
  const job = idStart(at("ids.job"), or(rawIds.job, DEFAULTS.ids.job));
  if (run === job || run.startsWith(job) || job.startsWith(run)) {
    throw new ConfigError(
      `${at(run.startsWith(job) ? "ids.run" : "ids.job")}: "${run}" and "${job}" are too much alike: the starts of the run ids and of the job ids must differ, and neither may begin with the other`,
    );
  }

  const rawCommands = part(at("commands"), or(raw.commands, {}), [...COMMANDS.map((one) => one.name), "wake"]);
  const commands: CompanyConfig["commands"] = { worker: "", next: "", done: "", fail: "", delegate: "" };
  for (const { name, needs } of COMMANDS) {
    const where = at(`commands.${name}`);
    const template = text(where, or(rawCommands[name], DEFAULTS.commands[name]));
    const held = placeholdersOf(template, where);
    const absent = Object.entries(needs).find(([placeholder]) => !held.includes(placeholder));
    if (absent !== undefined) throw new ConfigError(`${where}: the template needs {${absent[0]}}, ${absent[1]}: put it in (got ${shown(template)})`);
    commands[name] = template;
  }
  // The one command of the file that Foreman starts itself (§6.12). Left out, no worker is woken.
  if (rawCommands.wake !== undefined) commands.wake = wakeCommand(at("commands.wake"), rawCommands.wake);

  const rawServer = part(at("server"), or(raw.server, {}), ["port"]);
  const rawPaths = part(at("paths"), or(raw.paths, {}), PATHS);
  const rawLimits = part(at("limits"), or(raw.limits, {}), LIMITS);
  const rawRoutine = part(at("routine"), or(raw.routine, {}), ["pipeline"]);
  const header = text(at("tokenHeader"), or(raw.tokenHeader, DEFAULTS.tokenHeader));
  if (!TOKEN_HEADER.test(header)) refuse(at("tokenHeader"), "must match ^X-[A-Za-z0-9-]+$", raw.tokenHeader);

  return {
    name: raw.name === undefined ? basename(root) || root : text(at("name"), raw.name, 80),
    tokenHeader: header,
    ids: { run, job },
    cli: text(at("cli"), or(raw.cli, DEFAULTS.cli)),
    commands,
    server: { port: whole(at("server.port"), or(rawServer.port, DEFAULTS.server.port), 0, 65535) },
    paths: {
      state: path(at("paths.state"), or(rawPaths.state, DEFAULTS.paths.state)),
      instructions: path(at("paths.instructions"), or(rawPaths.instructions, DEFAULTS.paths.instructions)),
      automation: path(at("paths.automation"), or(rawPaths.automation, DEFAULTS.paths.automation)),
    },
    limits: {
      promptChars: whole(at("limits.promptChars"), or(rawLimits.promptChars, DEFAULTS.limits.promptChars), 1000, 200_000),
      taskChars: whole(at("limits.taskChars"), or(rawLimits.taskChars, DEFAULTS.limits.taskChars), 100, 100_000),
      reportBytes: whole(at("limits.reportBytes"), or(rawLimits.reportBytes, DEFAULTS.limits.reportBytes), 1024, 67_108_864),
      bodyBytes: whole(at("limits.bodyBytes"), or(rawLimits.bodyBytes, DEFAULTS.limits.bodyBytes), 1024, 16_777_216),
    },
    modules: listOfPaths(at("modules"), or(raw.modules, [])),
    routine: { pipeline: rawRoutine.pipeline == null ? null : text(at("routine.pipeline"), rawRoutine.pipeline) },
  };
}
