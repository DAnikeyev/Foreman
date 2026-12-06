// A config file as it is read, the command strings a prompt shows, and the name and the version of
// the package. No command string is written in the kernel: a prompt gets each one from the company
// file, and this is where its placeholders are filled.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError } from "./errors.ts";
import type { CommandValues } from "./types.ts";

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. */
export function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** The JSON of a file, of whatever shape it is; the loader of each file says what shape it needs. `{}` when the file is not there. Throws ConfigError when it is not JSON. `where` is the path as a message shows it. */
export function readJsonFile(file: string, where: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // A config file that is not there is an empty one: every field of it has its default.
    if (code === "ENOENT" || code === "ENOTDIR") return {};
    const said = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${where}: the file cannot be read (${said}): check that this user may read it`);
  }
  // An editor of Windows saves a byte order mark before the text. It names the encoding and is no JSON.
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${where}: the file does not hold JSON (${said}): make it a JSON object, or remove it to use the defaults`);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a command template may hold between braces, in the order every message lists them. */
const PLACEHOLDERS = ["cli", "worker", "job", "file", "reason", "role", "task"] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];
const LIST = PLACEHOLDERS.map((name) => `{${name}}`).join(", ");
/** A placeholder, or a brace that opens none. */
const BRACES = /\{([A-Za-z][A-Za-z0-9]*)\}|\{|\}/g;

/** The placeholders a template holds, after checking that every brace of it opens a known one. Throws ConfigError. */
function scan(template: string, where: string): Placeholder[] {
  const names: Placeholder[] = [];
  for (const match of template.matchAll(BRACES)) {
    const name = match[1];
    if (name === undefined) {
      const at = match.index ?? 0;
      const round = template.slice(Math.max(0, at - 12), at + 16);
      throw new ConfigError(`${where}: "${round}" has a brace that opens no placeholder: the placeholders are ${LIST}`);
    }
    const known = PLACEHOLDERS.find((one) => one === name);
    if (known === undefined) throw new ConfigError(`${where}: {${name}} is not a placeholder: the placeholders are ${LIST}`);
    names.push(known);
  }
  return names;
}

/** The placeholders a command template of the company file holds. Throws ConfigError for a brace that opens none, and for a placeholder nobody knows. */
export function placeholdersOf(template: string, where: string): readonly string[] {
  return scan(template, where);
}

/** Fills the placeholders of a command template. Throws ConfigError for a placeholder with no value. */
export function fillCommand(template: string, values: CommandValues, where: string): string {
  scan(template, where);
  return template.replace(BRACES, (_brace: string, name: Placeholder | undefined) => {
    // A worker that reads a prompt before it has a name, and a reason nobody wrote yet, have defaults.
    if (name === "worker") return values.worker ?? "<your worker name>";
    if (name === "reason") return values.reason ?? "the reason, in one line";
    const value = values[name as Exclude<Placeholder, "worker" | "reason">];
    if (typeof value !== "string" || value === "") {
      throw new ConfigError(`${where}: {${String(name)}} has no value: the command cannot be filled, so give a ${String(name)}`);
    }
    return value;
  });
}

/** The name of the package. */
export const NAME: "foreman" = "foreman";

/** The version of the package: the `version` of its own package.json, the file two folders above this module (`src/core` in a checkout, `dist/core` once built), read once when the module is loaded. "unknown" when the file is not there or has no version. */
export const VERSION: string = readVersion();

function readVersion(): string {
  try {
    const pkg: unknown = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json"), "utf8"));
    const version = isRecord(pkg) ? pkg.version : undefined;
    return typeof version === "string" && version !== "" ? version : "unknown";
  } catch {
    // A copy of the module without its package: the page says it does not know the version.
    return "unknown";
  }
}
