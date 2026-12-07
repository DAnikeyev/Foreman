// What a test reads of a card as the page's rules see it (§6.15, §6.17): what no card may carry, where
// its links go, what it says that nobody wrote, and the item of one job with its controls.

import assert from "node:assert/strict";
import { attributes, elements, text } from "./markup.ts";
import type { Tag } from "./markup.ts";
import { HOSTILE } from "./rig.ts";

/** The hostile text as markup shows it once it is escaped: a card that lets one character of it through as markup is caught. */
export const ESCAPED = HOSTILE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** What no card may have: an inline style, an event attribute, a script or a style tag (§6.15). Each is named by where it is. */
export function forbidden(markup: string): string[] {
  const found = attributes(markup)
    .filter((one) => one.name === "style" || /^on/i.test(one.name))
    .map((one) => `<${one.tag} ${one.name}>`);
  for (const tag of ["script", "style"]) {
    if (new RegExp(`<${tag}(?=[\\s>/])`, "i").test(markup)) found.push(`<${tag}>`);
  }
  return found;
}

/** Every `href` and every `src` that is not one of this page: it must begin with one slash, or be `#` (§6.15). */
export function abroad(markup: string): string[] {
  return attributes(markup)
    .filter((one) => (one.name === "href" || one.name === "src") && !(one.value.startsWith("/") || one.value === "#"))
    .map((one) => `${one.name}="${one.value}"`);
}

/** What a card says when a value it was given was none: a text nobody wrote. */
export function unsaid(markup: string): string[] {
  return ["undefined", "[object Object]", "NaN"].filter((word) => text(markup).includes(word));
}

/** The elements that hold text and text-like elements alone. */
const TEXT_ONLY = ["p", "button", "span", "label", "h1", "h2", "h3", "h4", "small", "strong", "em"];
/** What may not stand in one of those: an element that stands on its own line. The page closes the one before it, and what follows would stand somewhere else than the card wrote it. */
const BLOCKS = ["div", "p", "pre", "ul", "ol", "li", "table", "form", "blockquote", "fieldset", "dl", "hr", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6"];
const OPENING_BLOCK = new RegExp(`(?:${BLOCKS.join("|")})(?=[ >/])`, "i");

/** Every block an element of text alone holds, the first of each, named by where it is. */
export function misplaced(markup: string): string[] {
  const found: string[] = [];
  for (const tag of TEXT_ONLY) {
    for (const one of elements(markup, tag)) {
      const block = one.inner.match(new RegExp(`<${OPENING_BLOCK.source}`, "i"))?.[0];
      if (block !== undefined) found.push(`<${tag}> holds ${block}`);
    }
  }
  return found;
}

/** Every `data-post` and `data-drawer` of a markup: what it asks the page to do, each an address under /api/. */
export function asks(markup: string): { post: string[]; drawer: string[] } {
  const of = (name: string): string[] => attributes(markup)
    .filter((one) => one.name === name)
    .map((one) => one.value);
  return { post: of("data-post"), drawer: of("data-drawer") };
}

/** The item of one job on the board or in the queue: the `li.job` whose line under the title begins with the job's id. */
export function jobItem(markup: string, id: string): Tag {
  const found = elements(markup, "li").find((one) => (one.attrs.class ?? "").startsWith("job ") && one.inner.includes(`>${id} · `));
  assert.ok(found !== undefined, `the job ${id} has an item on the card`);
  return found;
}

/** The buttons in a markup, by the text they show: a control is found by what the operator reads on it. */
export function buttons(markup: string): Record<string, Record<string, string>> {
  const byLabel: Record<string, Record<string, string>> = {};
  for (const one of elements(markup, "button")) byLabel[text(one.inner)] = { ...one.attrs, label: text(one.inner) };
  return byLabel;
}

/** The rows of the tables in a markup: each row as the texts of its cells. */
export function rows(markup: string): string[][] {
  return elements(markup, "tr").map((row) => elements(row.inner, "td").concat(elements(row.inner, "th")).sort((one, other) => one.at - other.at).map((cell) => text(cell.inner)));
}

/** The control of a form by the name it sends: its tag and its attributes. Undefined when the form has no field of that name. */
export function field(form: Tag, name: string): Tag | undefined {
  return ["input", "textarea", "select"].flatMap((tag) => elements(form.inner, tag)).find((one) => one.attrs.name === name);
}
