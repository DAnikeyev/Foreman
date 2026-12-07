// A file of source read as code, for the structure tests (§7.13, tests 32 to 38): its comments are taken
// out, so that what is only said is not taken for what is done; its strings, template literals and
// regular expressions are told from its code; and its imports are listed with what they name. And the
// files of the repository, by paths relative to its root and with forward slashes, on every system.
//
// A small reader of JavaScript and TypeScript, and not a parser. It knows what the files of the kernel are
// made of; where it cannot tell two things apart it reads on as code, which can make a test fail and be
// looked at, and cannot let a fault through unseen. Its own test is source.test.ts.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

/** The root of the repository: three folders above this file. */
export const ROOT: string = fileURLToPath(new URL("../../../", import.meta.url));

export interface Import {
  /** The specifier as it is written in the file. */
  specifier: string;
  /** Where the specifier starts in the text: the offset of its first quote. */
  at: number;
  /** `import(…)`. */
  dynamic: boolean;
}

export interface Source {
  /** The text with its comments blanked: strings stay, so that each line keeps its imports and its place. */
  text: string;
  /** The code alone: comments, strings, template literals and regular expressions blanked. Offsets are the file's. */
  code: string;
  /** What the strings and template literals hold, in order. In a template, each `${…}` is one NUL. */
  strings: string[];
  /** What the file imports or re-exports from, in order of the text. */
  imports: Import[];
  /** Where the dynamic imports are whose argument is not a text literal. */
  computed: number[];
}

/** The words after which a `/` begins a regular expression, as after an operator. */
const OPERATOR_WORDS: ReadonlySet<string> = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "case", "do", "else", "yield", "await", "throw"]);
/** The characters after which a `/` begins a regular expression. */
const OPERATORS: ReadonlySet<string> = new Set(["(", "[", "{", ",", ";", "=", ":", "?", "!", "&", "|", "+", "-", "*", "%", "<", ">", "~", "^", "@"]);

/** The files under a folder of the repository, by path relative to its root, with forward slashes, sorted. None when the folder is not there. */
export function filesUnder(folder: string): string[] {
  const absolute = join(ROOT, ...folder.split("/"));
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

/** The file a relative specifier names, as a path relative to the root of the repository. Null for a bare name, as `node:fs` or a package is. */
export function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  return posix.normalize(posix.join(posix.dirname(from), specifier));
}

export function readSource(text: string): Source {
  const length = text.length;
  const textChars = text.split("");
  const codeChars = text.split("");
  const strings: string[] = [];
  const imports: Import[] = [];
  /** The last token read as code: a word, or one character of punctuation. It says whether a `/` that comes now divides or opens a regular expression. */
  let last = "";

  /** Blanks a comment in both texts. A line break stays, so that offsets and line numbers are the file's. */
  function blankComment(from: number, to: number): void {
    for (let at = from; at < to; at += 1) {
      if (textChars[at] === "\n") continue;
      textChars[at] = " ";
      codeChars[at] = " ";
    }
  }

  /** Blanks a literal in the code alone: the text keeps it, for a line to keep its imports. */
  function blankLiteral(from: number, to: number): void {
    for (let at = from; at < to; at += 1) {
      if (codeChars[at] !== "\n") codeChars[at] = " ";
    }
  }

  /** Reads a string from its quote, and gives the offset after its end. */
  function readString(at: number, quote: string): number {
    let end = at + 1;
    let content = "";
    while (end < length && text[end] !== quote && text[end] !== "\n") {
      // An escape is kept as it is written: nothing here needs what it means.
      if (text[end] === "\\") {
        content += text.slice(end, end + 2);
        end += 2;
        continue;
      }
      content += text[end];
      end += 1;
    }
    const stop = end < length && text[end] === quote ? end + 1 : end;
    strings.push(content);
    blankLiteral(at, stop);
    // The specifier of an import: what comes after `from`, after `import`, or in the paren of an `import(`.
    const before = codeChars.slice(Math.max(0, at - 12), at).join("");
    const dynamic = /\bimport\s*\(\s*$/.test(before);
    if (dynamic || /\bfrom\s*$/.test(before) || /\bimport\s*$/.test(before)) imports.push({ specifier: content, at, dynamic });
    last = quote;
    return stop;
  }

  /** Reads a regular expression from its first slash, and gives the offset after its flags. */
  function readRegex(at: number): number {
    let end = at + 1;
    let inClass = false;
    while (end < length && text[end] !== "\n") {
      const char = text[end];
      if (char === "\\") {
        end += 2;
        continue;
      }
      if (char === "[") inClass = true;
      else if (char === "]") inClass = false;
      else if (char === "/" && !inClass) {
        end += 1;
        break;
      }
      end += 1;
    }
    while (end < length && /[a-z]/i.test(text[end])) end += 1;
    blankLiteral(at, end);
    last = "/";
    return end;
  }

  /** Reads a template literal from its backtick, and gives the offset after its end. */
  function readTemplate(at: number): number {
    let end = at + 1;
    let content = "";
    while (end < length && text[end] !== "`") {
      if (text[end] === "\\") {
        content += text.slice(end, end + 2);
        end += 2;
        continue;
      }
      // An expression in the template is code, and is read as code; in what the template holds it is one NUL.
      if (text[end] === "$" && text[end + 1] === "{") {
        content += "\x00";
        blankLiteral(at, end);
        end = readCode(end + 2, "}");
        blankLiteral(at, end);
        continue;
      }
      content += text[end];
      end += 1;
    }
    const stop = end < length ? end + 1 : end;
    strings.push(content);
    blankLiteral(at, stop);
    last = "`";
    return stop;
  }

  /** Reads code from `from` until the bracket `until` closes at the top, and gives the offset after it. All of it when `until` is null. */
  function readCode(from: number, until: ")" | "}" | null): number {
    let at = from;
    let depth = 0;
    while (at < length) {
      const char = text[at];
      if (char === until && depth === 0) return at + 1;
      if (char === "/" && text[at + 1] === "/") {
        const end = text.indexOf("\n", at);
        const stop = end === -1 ? length : end;
        blankComment(at, stop);
        at = stop;
        continue;
      }
      if (char === "/" && text[at + 1] === "*") {
        const end = text.indexOf("*/", at + 2);
        const stop = end === -1 ? length : end + 2;
        blankComment(at, stop);
        at = stop;
        continue;
      }
      if (char === '"' || char === "'") {
        at = readString(at, char);
        continue;
      }
      if (char === "`") {
        at = readTemplate(at);
        continue;
      }
      // A `/` opens a regular expression after an operator or a word that needs one, and divides otherwise.
      if (char === "/" && (OPERATORS.has(last) || OPERATOR_WORDS.has(last))) {
        at = readRegex(at);
        continue;
      }
      if (/[A-Za-z_$]/.test(char)) {
        let end = at;
        while (end < length && /[\w$]/.test(text[end])) end += 1;
        last = text.slice(at, end);
        at = end;
        continue;
      }
      if (!/\s/.test(char)) {
        if (char === "{" || char === "(" || char === "[") depth += 1;
        else if (char === "}" || char === ")" || char === "]") depth = Math.max(0, depth - 1);
        last = char;
      }
      at += 1;
    }
    return length;
  }

  readCode(0, null);
  const code = codeChars.join("");
  const uncommented = textChars.join("");
  const computed: number[] = [];
  for (const found of code.matchAll(/\bimport\s*\(/g)) {
    // A literal was listed as an import; anything else is a path that is made at run time.
    if (!imports.some((one) => one.dynamic && one.at > found.index && one.at <= found.index + 12)) computed.push(found.index);
  }
  return { text: uncommented, code, strings, imports, computed };
}

/** The source files under a folder: every `.ts`, `.js`, `.mts` and `.mjs` file, read. */
export function sourcesUnder(folder: string): { file: string; source: Source }[] {
  return filesUnder(folder)
    .filter((file) => /\.(ts|js|mts|mjs)$/.test(file))
    .map((file) => ({ file, source: readSource(readFileSync(join(ROOT, ...file.split("/")), "utf8")) }));
}

/** What a file of the repository holds. */
export function readFile(file: string): string {
  return readFileSync(join(ROOT, ...file.split("/")), "utf8");
}

/** How many lines a text has: one for each line break, and one more when the last line has none. */
export function linesOf(text: string): number {
  return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

interface Exports {
  /** The names a module has when it is loaded. */
  values: string[];
  /** The names it has as types, which are gone when it is loaded. */
  types: string[];
}

const EXPORTS = new Map<string, Exports>();
const DECLARATION = /^export (?:declare )?(?:abstract )?(?:async )?(function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
const RE_EXPORT_STAR = /^export (type )?\* from (["'])([^"']+)\2/gm;
const RE_EXPORT_NAMED = /^export (type )?\{([^}]*)\}(?: from (["'])([^"']+)\4)?/gm;
const ONE_NAME = /^(type )?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/;

/**
 * What a file exports, as its text says: the names of the declarations it makes, and those it re-exports,
 * followed into the file that declares them. A name that is aliased is exported under its alias.
 */
export function exportsOf(file: string): Exports {
  const known = EXPORTS.get(file);
  if (known !== undefined) return known;
  const values = new Set<string>();
  const types = new Set<string>();
  // Said first, so that a file that re-exports its own name in a ring is not read for ever.
  EXPORTS.set(file, { values: [], types: [] });
  const { text } = readSource(readFile(file));
  for (const found of text.matchAll(RE_EXPORT_STAR)) {
    const target = resolveImport(file, found[3]);
    if (target === null) continue;
    const other = exportsOf(target);
    for (const name of other.types) types.add(name);
    if (found[1] === undefined) for (const name of other.values) values.add(name);
  }
  for (const found of text.matchAll(RE_EXPORT_NAMED)) {
    for (const piece of found[2].split(",")) {
      const named = ONE_NAME.exec(piece.trim());
      // What is not a plain name, or aliased to one, is not read here: the test that uses this compares with what the module has when it is loaded.
      if (named === null) continue;
      (found[1] !== undefined || named[1] !== undefined ? types : values).add(named[3] ?? named[2]);
    }
  }
  for (const found of text.matchAll(DECLARATION)) {
    (found[1] === "interface" || found[1] === "type" ? types : values).add(found[2]);
  }
  if (/^export default\b/m.test(text)) values.add("default");
  const exports = { values: [...values].sort(), types: [...types].sort() };
  EXPORTS.set(file, exports);
  return exports;
}
