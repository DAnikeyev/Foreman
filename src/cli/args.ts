// Reading a command line against the usage of its command (commands.ts). The usage is the one
// description of what a command takes, its positional words and its options, so `help`, this reader
// and the message of a missing argument cannot disagree. What is wrong with a command line is a
// refusal like any other: it says what was wrong and what to give.
import { Refusal } from "../core/index.ts";
import type { CommandDef } from "./types.ts";

/** The global option of §6.18: every command takes it, after its own words. */
export const ROOT = "--root";
/** What a message says when the folder is missing: the option needs no command to be explained. */
export const ROOT_USAGE = `${ROOT} {dir}`;

/** What the usage of a command says it takes. */
export interface Shape {
  /** The positional words, as the usage writes them: `{id}`. */
  positional: string[];
  /** The options that take a word: `--as`. */
  values: string[];
  /** The options that stand alone: `--quiet`. */
  switches: string[];
}

// A word of a usage: what stands between braces, which may hold spaces (`{tick or task}`), or one word.
const TOKEN = /\{[^}]*\}|\S+/g;
const INTEGER = /^-?\d+$/;
const SHOWN = 80;

/** Reads the usage of a command: its positional words, and which of its options take a word. */
export function shapeOf(def: CommandDef): Shape {
  const tokens = def.usage.match(TOKEN) ?? [];
  const name = def.name.split(" ");
  if (tokens.slice(0, name.length).join(" ") !== def.name) {
    throw new TypeError(`the usage of "${def.name}" does not begin with its name: ${def.usage}`);
  }
  const shape: Shape = { positional: [], values: [], switches: [] };
  let at = name.length;
  while (at < tokens.length && !tokens[at].startsWith("--")) {
    shape.positional.push(tokens[at]);
    at += 1;
  }
  while (at < tokens.length) {
    const next = tokens[at + 1];
    // An option followed by a word between braces takes that word; one at the end, or followed by another option, stands alone.
    if (next !== undefined && !next.startsWith("--")) {
      shape.values.push(tokens[at]);
      at += 2;
    } else {
      shape.switches.push(tokens[at]);
      at += 1;
    }
  }
  return shape;
}

/** A command line as it was read. */
export interface Arguments {
  /** The usage of the command, as `help` prints it: what the message of a wrong line ends with. */
  readonly usage: string;
  /** The positional words the usage names, as it writes them. */
  readonly positional: readonly string[];
  /** The positional words that were given. */
  readonly words: readonly string[];
  /** The word of each option that takes one, by the option. */
  readonly values: Readonly<Record<string, string>>;
  /** The options that stand alone, when they were given. */
  readonly switches: Readonly<Record<string, true>>;
}

/** Reads the words after a command's name: `--flag value`, an option that stands alone, and the positional words. Throws Refusal (400). */
export function read(args: readonly string[], def: CommandDef): Arguments {
  const shape = shapeOf(def);
  const takes = new Set([ROOT, ...shape.values]);
  const stands = new Set(shape.switches);
  const words: string[] = [];
  const values: Record<string, string> = {};
  const switches: Record<string, true> = {};
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (!word.startsWith("--")) {
      words.push(word);
      continue;
    }
    if (stands.has(word)) {
      switches[word] = true;
      continue;
    }
    if (!takes.has(word)) throw new Refusal(400, `unknown option "${word}": ${def.usage}`);
    const next = args[at + 1];
    // Nothing after the option, or another option of this command: the word it takes was left out.
    // Any other text is its value, two dashes or not: a reason may begin with them.
    if (next === undefined || takes.has(next) || stands.has(next)) {
      throw new Refusal(400, `${word} is needed: ${word === ROOT ? ROOT_USAGE : def.usage}`);
    }
    values[word] = next;
    at += 1;
  }
  return { usage: def.usage, positional: shape.positional, words, values, switches };
}

/** The positional word at `at`, or the refusal of a missing argument: `{argument} is needed: {usage}` (§6.18). */
export function word(args: Arguments, at: number): string {
  const found = args.words[at];
  if (found === undefined) throw new Refusal(400, `${args.positional[at] ?? "an argument"} is needed: ${args.usage}`);
  return found;
}

/** The usage names no positional word past `most`: one that is there was not meant for this command. */
export function noMore(args: Arguments, most: number): void {
  const extra = args.words[most];
  if (extra === undefined) return;
  const shown = extra.length > SHOWN ? `${extra.slice(0, SHOWN)}…` : extra;
  throw new Refusal(400, `unknown argument "${shown}": ${args.usage}`);
}

/** The word of an option as a whole number; undefined when the option was not given. With a `least` and a `most` the command line holds it to them, and without them the area that owns the field says what its range is. Throws Refusal (400). */
export function whole(args: Arguments, option: string, least?: number, most?: number): number | undefined {
  const text = args.values[option];
  if (text === undefined) return undefined;
  const value = INTEGER.test(text.trim()) ? Number(text.trim()) : Number.NaN;
  const range = least === undefined ? "" : most === undefined ? ` from ${least} up` : ` from ${least} to ${most}`;
  if (!Number.isInteger(value) || (least !== undefined && value < least) || (most !== undefined && value > most)) {
    throw new Refusal(400, `${option} must be a whole number${range} (got "${text}")`);
  }
  return value;
}

/** The word of an option when it is one of `allowed`; undefined when the option was not given. Throws Refusal (400). */
export function choice<T extends string>(args: Arguments, option: string, allowed: readonly T[]): T | undefined {
  const text = args.values[option];
  if (text === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(text)) {
    throw new Refusal(400, `${option} must be one of ${allowed.join(", ")} (got "${text}")`);
  }
  return text as T;
}
