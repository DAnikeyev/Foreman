// transports.json: the headless transports of the company. Each is the command line of a worker
// program, which Foreman starts once for every job it takes (§6.12). The kernel writes no command of
// its own: the program, its arguments, its working folder and what it adds to the environment come
// from this file, which is read when a process starts (§6.5.1).
//
// What is wrong is refused by a message that names the transport, the field and what to give, before
// a job is handed to a program that cannot do it.
import { existsSync } from "node:fs";
import { ConfigError, isPlainRelative, isRecord, readJsonFile } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { HeadlessConfig } from "./types.ts";

/** Where the file is, as a message names it: relative to the root (§6.5.2). */
const FILE = "company/config/transports.json";
/** The five fields of a transport. `command` is needed; each of the others has a default. */
const FIELDS = ["title", "command", "concurrency", "cwd", "env"];
/** The id of a transport: what its children are leased under, for a worker's name (§6.12). */
const ID = /^[a-z][a-z0-9-]*$/;
/** The transport that is built in and is not written in the file: its workers come to the queue by themselves. */
const BUILT_IN = "bridge";
/** The most children a transport runs at once (§6.5.6). */
const MOST_AT_ONCE = 8;
/** Where a transport that says no `cwd` is started: the root itself. A plain path has no dot part, so this one says the default and nothing else. */
const THE_ROOT = ".";
/** The placeholders a command may hold (§6.5.6), in the order every message lists them. */
const PLACEHOLDERS = ["node", "root", "promptFile", "prompt", "job"];
/** A placeholder between braces, with a word inside. A brace that opens no word is a character of an argument, and is left alone. */
const BRACED = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
/** The two endings of the scripts of the platform's shell (§6.5.6), apart from the message that refuses them. */
const SHELL_SCRIPT = [".cmd", ".bat"];

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. */
function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** `file` is the file the value was read from, as a message names it: another than this one for the one command of company.json that is a command line. */
function refuse(where: string, what: string, got: unknown, file: string = FILE): never {
  throw new ConfigError(`${file}: ${where}: ${what} (got ${shown(got)})`);
}

/** A text that says something: it is kept trimmed. */
function text(where: string, value: unknown, what: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") return refuse(where, what, value);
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

/** The command line: the program first, its arguments after. The program is no script of a shell, and every word between braces is one of `placeholders`. `file` is the file it was read from, as a message names it. */
function command(where: string, value: unknown, file: string = FILE, placeholders: readonly string[] = PLACEHOLDERS): string[] {
  const list = placeholders.map((one) => `{${one}}`).join(", ");
  if (!Array.isArray(value)) return refuse(where, "must be an array of strings, the program first and its arguments after", value, file);
  if (value.length === 0) return refuse(where, "must hold at least the program, and its arguments after", value, file);
  return value.map((one: unknown, index: number): string => {
    const at = `${where}[${index}]`;
    if (typeof one !== "string") return refuse(at, "must be a text", one, file);
    if (index === 0) {
      if (one.trim() === "") return refuse(at, "must name the program to start", one, file);
      const program = one.trim().toLowerCase();
      if (SHELL_SCRIPT.some((ending) => program.endsWith(ending))) {
        throw new ConfigError(`${file}: ${where}: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs`);
      }
    }
    for (const match of one.matchAll(BRACED)) {
      if (!placeholders.includes(match[1] ?? "")) {
        throw new ConfigError(`${file}: ${at}: ${match[0]} is not a placeholder: the placeholders are ${list}`);
      }
    }
    return one;
  });
}

/** What `commands.wake` of company.json may hold between braces (§6.12), in the order every message lists them. */
const WAKE_PLACEHOLDERS = ["node", "root", "job", "role"];

/**
 * `commands.wake` of company.json (§6.12): the one command of that file that Foreman starts itself, a
 * command line as this file writes one, checked by the same rules. Throws ConfigError.
 */
export function readWakeCommand(value: readonly string[]): string[] {
  return command("commands.wake", value, "company/config/company.json", WAKE_PLACEHOLDERS);
}

/** What the child is given beside the environment: a name of a variable and its value, as texts. Never a secret: the file is committed. */
function environment(where: string, value: unknown): Record<string, string> {
  if (!isRecord(value)) return refuse(where, "must be an object from the names of environment variables to their values, as texts", value);
  const env: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    // A name is what the system reads up to the first "=": one that holds it names no variable.
    if (key === "" || key.includes("=")) return refuse(where, 'must be an object whose keys are names of environment variables, none empty and none holding "="', value);
    if (typeof entry !== "string") return refuse(`${where}.${key}`, "must be a text: the value the variable is given", entry);
    env[key] = entry;
  }
  return env;
}

/** One entry of the file, at its id. */
function readTransport(id: string, entry: unknown): HeadlessConfig {
  const where = `transports.${id}`;
  if (!ID.test(id)) {
    throw new ConfigError(`${FILE}: ${where}: the id must match ^[a-z][a-z0-9-]*$: lower case letters, digits and dashes, and a letter first (got ${shown(id)})`);
  }
  if (id === BUILT_IN) {
    throw new ConfigError(`${FILE}: ${where}: "bridge" is built in, and its workers come to the queue by themselves: give this transport another id`);
  }
  if (!isRecord(entry)) return refuse(where, `must be an object with the fields ${FIELDS.join(", ")}`, entry);
  for (const key of Object.keys(entry)) {
    if (!FIELDS.includes(key)) throw new ConfigError(`${FILE}: ${where}: unknown field "${key}": the fields are ${FIELDS.join(", ")}`);
  }
  if (entry.command === undefined) throw new ConfigError(`${FILE}: ${where}.command is needed`);
  return {
    id,
    // The page calls a transport by its title: the id says it when the file does not.
    title: entry.title === undefined ? id : text(`${where}.title`, entry.title, "must be a non-empty text"),
    command: command(`${where}.command`, entry.command),
    concurrency: entry.concurrency === undefined ? 1 : whole(`${where}.concurrency`, entry.concurrency, 1, MOST_AT_ONCE),
    cwd: entry.cwd === undefined ? THE_ROOT : path(`${where}.cwd`, entry.cwd),
    env: entry.env === undefined ? {} : environment(`${where}.env`, entry.env),
  };
}

/** Throws ConfigError. */
export function loadTransports(ctx: Ctx): HeadlessConfig[] {
  const raw = readJsonFile(ctx.paths.transports, FILE);
  if (!isRecord(raw)) throw new ConfigError(`${FILE}: the file must hold a JSON object (got ${shown(raw)})`);
  for (const key of Object.keys(raw)) {
    if (key !== "transports") throw new ConfigError(`${FILE}: unknown field "${key}": the fields are transports`);
  }
  // A file that is not there is an empty one (§6.5.1): the bridge alone, and no headless transport.
  if (raw.transports === undefined) {
    if (!existsSync(ctx.paths.transports)) return [];
    throw new ConfigError(`${FILE}: transports is needed`);
  }
  if (!isRecord(raw.transports)) {
    throw new ConfigError(`${FILE}: transports must be an object, one transport an entry and its id the key (got ${shown(raw.transports)})`);
  }
  return Object.entries(raw.transports).map(([id, entry]) => readTransport(id, entry));
}
