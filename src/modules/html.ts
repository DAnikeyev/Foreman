// What a card builds its HTML with (§6.15, §7.12): a tag whose every interpolation becomes text, and
// two ways to put markup that was trusted on purpose. A card is the one place where text a model
// wrote (a title, a report line, an error) meets the page, so the default is the safe one: nothing
// reaches the page as markup unless the card's own code said so.

import type { Html } from "../http/index.ts";

/** What makes a character mean something else in HTML, in text and inside an attribute alike. */
const MARKUP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const SIGNS = /[&<>"']/g;

/**
 * Whether a value is markup that was trusted on purpose: what `html`, `raw` or `pathUrl` made. The
 * mark is read from the value and not asked of a table of this loading of the kernel, so the tag
 * trusts the markup another loading made: a company module is handed these same functions and
 * nothing else. A string that was only told to be `Html` carries no mark, and is escaped.
 */
function isMarkup(value: unknown): value is Html {
  return value instanceof String && (value as { kind?: unknown }).kind === "html";
}

/** A string carries no mark of its own, so the mark rides on a String object: it reads as its text wherever a string is read. */
function mark(text: string): Html {
  return Object.defineProperty(new String(text), "kind", { value: "html" }) as unknown as Html;
}

/** The JSON of a value; what `String` makes of it when JSON cannot hold it (a ring, a function). */
function jsonOf(value: object): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * What the tag puts for one value. Text is escaped; nothing is put for `null` and `undefined`; a
 * list joins its items with nothing between, as the list of a card is made of its own elements;
 * anything else is its JSON, escaped. Markup that was trusted is the one thing given as it is.
 */
export function escapeHtml(value: unknown): string {
  if (isMarkup(value)) return String(value);
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(escapeHtml).join("");
  const text = typeof value === "string" ? value : typeof value === "object" ? jsonOf(value) : String(value);
  return text.replace(SIGNS, (sign) => MARKUP[sign] ?? sign);
}

/** The escaping tag: every interpolation becomes text. An `Html` value passes as it is. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  let out = "";
  // The parts between the interpolations are the card's own markup: they are put as they were written.
  for (let at = 0; at < values.length; at += 1) out += (strings[at] ?? "") + escapeHtml(values[at]);
  return mark(out + (strings[strings.length - 1] ?? ""));
}

/** Marks markup as HTML. For the markup of a card, never for text a model wrote. */
export function raw(value: string): Html {
  return isMarkup(value) ? value : mark(String(value));
}

/**
 * What a URL cannot hold as it is written: a blank or a control (a blank ends an attribute that is
 * not quoted, and the URL of a browser drops a tab or a line break), a quote or a bracket, the two
 * marks of a tag, a backslash (a browser reads it as a slash, and a second slash after the first
 * names another host) and a backtick.
 */
const NOT_IN_A_URL = /[\s\x00-\x1f\x7f"'`\[\]<>\\]/;

/**
 * Whether a path is one of this page alone: it begins with one slash, so it names no other host,
 * and it holds nothing a URL or an attribute cannot carry. What a card puts into an attribute as a
 * URL is judged here, and nowhere else.
 */
export function isPagePath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !NOT_IN_A_URL.test(path);
}

/** A URL for `href` and `src`: a path that begins with one slash and has no quote, no bracket and no blank; anything else gives `#`. */
export function pathUrl(path: string): Html {
  return mark(isPagePath(path) ? path : "#");
}
