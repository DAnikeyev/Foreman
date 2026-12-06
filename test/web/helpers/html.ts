/**
 * The smallest HTML reader the tests need. It turns the page's document and a card's html into the
 * tree the fake document holds, and it answers the selectors the shell and the tests use. It reads
 * the well-formed markup the page and the server write: every element closed, attributes quoted.
 */

export interface ParsedText {
  kind: "text";
  text: string;
}

export interface ParsedElement {
  kind: "element";
  name: string;
  attrs: Record<string, string>;
  children: ParsedNode[];
}

export type ParsedNode = ParsedText | ParsedElement;

/** An element whose attributes can be read, as the selector sees it. */
export interface Tagged {
  name: string;
  attrs: Record<string, string>;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Their content is text to the closing tag: nothing in it is markup. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** The text an entity stands for. One nobody here knows is left as it is. */
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole: string, body: string) => {
    if (body[0] !== "#") return NAMED[body.toLowerCase()] ?? whole;
    const code = body[1].toLowerCase() === "x" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    return Number.isNaN(code) ? whole : String.fromCodePoint(code);
  });
}

/** Where a tag ends: the first `>` outside the quotes of an attribute. */
function tagEnd(source: string, from: number): number {
  let quote = "";
  for (let at = from; at < source.length; at += 1) {
    const char = source[at];
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at;
  }
  return -1;
}

const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;

/** The attributes of what stands between a tag's name and its end. */
function attributes(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = new RegExp(ATTRIBUTE.source, "y");
  let at = 0;
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at])) at += 1;
    if (at >= text.length) break;
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found === null) break;
    attrs[found[1].toLowerCase()] = decode(found[2] ?? found[3] ?? found[4] ?? "");
    at = pattern.lastIndex;
  }
  return attrs;
}

/** Parses markup into a tree. An element nobody closes is closed by the end of the markup. */
export function parseHtml(source: string): ParsedNode[] {
  const root: ParsedElement = { kind: "element", name: "#root", attrs: {}, children: [] };
  const open = [root];
  const text = (value: string) => {
    if (value !== "") open[open.length - 1].children.push({ kind: "text", text: value });
  };
  let at = 0;
  while (at < source.length) {
    const start = source.indexOf("<", at);
    if (start === -1) {
      text(decode(source.slice(at)));
      break;
    }
    text(decode(source.slice(at, start)));
    const end = tagEnd(source, start + 1);
    if (end === -1) {
      text(decode(source.slice(start)));
      break;
    }
    const inside = source.slice(start + 1, end);
    at = end + 1;
    if (inside.startsWith("!--")) {
      const endOfComment = source.indexOf("-->", start);
      at = endOfComment === -1 ? source.length : endOfComment + 3;
    } else if (inside.startsWith("!") || inside.startsWith("?")) {
      continue;
    } else if (inside.startsWith("/")) {
      const name = inside.slice(1).trim().toLowerCase();
      const found = open.findLastIndex((element) => element.name === name);
      if (found > 0) open.length = found;
    } else {
      const selfClosing = inside.endsWith("/");
      const body = selfClosing ? inside.slice(0, -1) : inside;
      const name = /^[a-zA-Z][^\s/>]*/.exec(body)?.[0].toLowerCase() ?? "";
      if (name === "") continue;
      const element: ParsedElement = { kind: "element", name, attrs: attributes(body.slice(name.length)), children: [] };
      open[open.length - 1].children.push(element);
      if (VOID.has(name) || selfClosing) continue;
      if (RAW_TEXT.has(name)) {
        const closing = source.toLowerCase().indexOf(`</${name}`, at);
        const until = closing === -1 ? source.length : closing;
        text(decode(source.slice(at, until)));
        at = until === source.length ? until : tagEnd(source, until + 1) + 1;
        continue;
      }
      open.push(element);
    }
  }
  return root.children;
}

/** Every element of a tree, each before its children. */
export function elementsOf(nodes: readonly ParsedNode[], out: ParsedElement[] = []): ParsedElement[] {
  for (const node of nodes) {
    if (node.kind === "element") {
      out.push(node);
      elementsOf(node.children, out);
    }
  }
  return out;
}

interface Condition {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: { name: string; value?: string }[];
}

const TOKEN = /[#.][\w-]+|\[[^\]]*\]|[\w-]+|\*/y;
const BRACKET = /^\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]$/;

/** One simple selector: a tag, an id, classes and attributes, with nothing between them. */
function condition(selector: string): Condition {
  const found: Condition = { classes: [], attrs: [] };
  const pattern = new RegExp(TOKEN.source, "y");
  let at = 0;
  while (at < selector.length) {
    if (/\s/.test(selector[at])) throw new Error(`the fake document reads no combinator: "${selector}"`);
    pattern.lastIndex = at;
    const token = pattern.exec(selector);
    if (token === null) throw new Error(`the fake document cannot read the selector "${selector}"`);
    const [word] = token;
    if (word[0] === "#") found.id = word.slice(1);
    else if (word[0] === ".") found.classes.push(word.slice(1));
    else if (word[0] === "[") {
      const inner = BRACKET.exec(word);
      if (inner === null) throw new Error(`the fake document cannot read the selector "${selector}"`);
      found.attrs.push({ name: inner[1], value: inner[4] === undefined ? (inner[2] ?? inner[3]) : inner[4] });
    } else found.tag = word === "*" ? undefined : word.toLowerCase();
    at = pattern.lastIndex;
  }
  return found;
}

/** Whether an element is what a selector names. A list separated by commas asks for any of them. */
export function matchesTag(element: Tagged, selector: string): boolean {
  return selector.split(",").some((part) => {
    const want = condition(part.trim());
    if (want.tag !== undefined && element.name !== want.tag) return false;
    if (want.id !== undefined && element.attrs.id !== want.id) return false;
    const classes = (element.attrs.class ?? "").split(/\s+/);
    if (want.classes.some((name) => !classes.includes(name))) return false;
    return want.attrs.every(({ name, value }) => (value === undefined ? name in element.attrs : element.attrs[name] === value));
  });
}
