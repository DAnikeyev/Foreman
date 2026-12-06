// What a test reads of the HTML a card rendered, with no browser here: its elements with their
// attributes as the page reads them back, what a form sends as the shell makes it (§7.2), and its
// text. The reader is for the markup a card makes: a tag a card does not nest in itself, and the
// five entities the tag writes (§7.12).

export interface Tag {
  name: string;
  /** Where the element opens in the markup it was read from. */
  at: number;
  attrs: Record<string, string>;
  /** What stands between the element and its closing tag; nothing for one that closes itself. */
  inner: string;
}

/** The entities the tag makes, as a browser reads them back before anything else looks at the attribute. */
export function decoded(text: string): string {
  const signs: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (whole: string, name: string): string => signs[name] ?? whole);
}

/** The attributes of an opening tag, by name. One that stands alone is there with an empty value. */
function attributesOf(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
    attrs[match[1]] = decoded(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

const CLOSING_ITSELF = new Set(["input", "br", "hr", "img", "meta", "link"]);

/** Every element of a tag, in the order of the markup. */
export function elements(markup: string, tag: string): Tag[] {
  const found: Tag[] = [];
  for (const match of markup.matchAll(new RegExp(`<${tag}(?=[\\s>])([^>]*)>`, "g"))) {
    const at = match.index;
    const source = match[1].trim();
    const selfClosed = source.endsWith("/");
    const alone = selfClosed || CLOSING_ITSELF.has(tag);
    const end = alone ? at + match[0].length : markup.indexOf(`</${tag}>`, at);
    found.push({
      name: tag,
      at,
      attrs: attributesOf(selfClosed ? source.slice(0, -1) : source),
      inner: markup.slice(at + match[0].length, end === -1 ? markup.length : end),
    });
  }
  return found;
}

/** The element of a tag that opens at `at`, whole: what stands in it to its own closing tag, the elements of the tag inside it counted. Undefined when it is never closed. */
export function element(markup: string, tag: string, at: number): Tag | undefined {
  const opened = markup.indexOf(">", at);
  if (opened === -1) return undefined;
  const source = markup.slice(at + tag.length + 1, opened).trim();
  if (source.endsWith("/") || CLOSING_ITSELF.has(tag)) return { name: tag, at, attrs: attributesOf(source.replace(/\/$/, "")), inner: "" };
  const next = new RegExp(`<(/?)${tag}(?=[\\s>/])`, "g");
  next.lastIndex = opened + 1;
  let depth = 1;
  for (let match = next.exec(markup); match !== null; match = next.exec(markup)) {
    depth += match[1] === "/" ? -1 : 1;
    if (depth === 0) return { name: tag, at, attrs: attributesOf(source), inner: markup.slice(opened + 1, match.index) };
  }
  return undefined;
}

/** The text of every element of a tag that is not nested in itself, in the order of the markup: the headings of a card, the options of a select. */
export function says(markup: string, tag: string): string[] {
  return elements(markup, tag).map((one) => text(one.inner));
}

/** Every element of a tag that has a class, whole: a column of the board, a stage of a run, a line of a list. */
export function withClass(markup: string, tag: string, name: string): Tag[] {
  const found: Tag[] = [];
  for (const match of markup.matchAll(new RegExp(`<${tag}(?=[\\s>])`, "g"))) {
    const one = element(markup, tag, match.index);
    if (one !== undefined && (one.attrs.class ?? "").split(/\s+/).includes(name)) found.push(one);
  }
  return found;
}

/** The elements that stand inside a line of text: taking them out leaves no blank, where any other element ends a word. */
const INLINE = new Set(["a", "b", "button", "code", "em", "i", "label", "s", "small", "span", "strong", "time", "u"]);

/** The text of a markup as a reader sees it: an element that stands on its own ends a word and begins none, so it stands for a blank; the entities are read back and the blanks folded. */
export function text(markup: string): string {
  const plain = markup.replace(/<([^>]*)>/g, (_whole: string, inner: string): string => {
    const name = inner.replace(/^\/?([a-zA-Z][a-zA-Z0-9-]*).*/, "$1").toLowerCase();
    return INLINE.has(name) ? "" : " ";
  });
  return decoded(plain).replace(/\s+/g, " ").trim();
}

/** Every attribute of every tag, with the tag it is on: what a test looks through for what the page forbids. */
export function attributes(markup: string): { tag: string; name: string; value: string }[] {
  const found: { tag: string; name: string; value: string }[] = [];
  for (const match of markup.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
    for (const [name, value] of Object.entries(attributesOf(match[2]))) found.push({ tag: match[1], name, value });
  }
  return found;
}

/** How the shell tells a control (§7.2, `typeOf`): by its tag, and an input by its type. A hidden input is read as text: the kind of a spec reaches the server as "daily". */
function typeOf(control: Tag): string {
  if (control.name === "select") return "select";
  if (control.name === "textarea") return "text";
  const type = (control.attrs.type ?? "text").toLowerCase();
  if (type === "checkbox" || type === "radio") return type;
  if (type === "number" || type === "range") return "number";
  return ["button", "submit", "reset", "file", "image"].includes(type) ? "skip" : "text";
}

/** What a control holds as its markup came with it (§7.2, `valueOf`): the value written in it, or whether it is ticked. */
function held(control: Tag): string | boolean | string[] {
  const type = typeOf(control);
  if (type === "checkbox" || type === "radio") return "checked" in control.attrs;
  if (type === "select") {
    const options = elements(control.inner, "option");
    const chosen = options.filter((one) => "selected" in one.attrs);
    if ("multiple" in control.attrs) return chosen.map((one) => one.attrs.value ?? "");
    const picked = chosen[0] ?? options[0];
    return picked === undefined ? "" : picked.attrs.value ?? "";
  }
  return control.name === "textarea" ? text(control.inner) : control.attrs.value ?? "";
}

/**
 * What the page sends for a form: its fields by name, as the shell reads them from the page (§7.2,
 * `fieldsOf`). A text is a string, a number a number, a checkbox a boolean and a `select` with
 * `multiple` an array of strings; an empty text is left out, and so is a control that sends nothing.
 */
export function sent(form: Tag): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const controls = ["input", "textarea", "select"].flatMap((tag) => elements(form.inner, tag)).sort((one, other) => one.at - other.at);
  for (const control of controls) {
    const name = control.attrs.name;
    if (name === undefined || "disabled" in control.attrs) continue;
    const type = typeOf(control);
    if (type === "skip") continue;
    const value = held(control);
    if (type === "checkbox") body[name] = value === true;
    else if (type === "radio") {
      if (value === true) body[name] = control.attrs.value ?? "";
    } else if (type === "number") {
      if (String(value).trim() !== "" && Number.isFinite(Number(value))) body[name] = Number(value);
    } else if (Array.isArray(value)) body[name] = value;
    else if (String(value) !== "") body[name] = String(value);
  }
  return body;
}

/** A card's markup, read: its buttons, its links, its forms with what they send, the texts it copies and its boxes of text. */
export function read(markup: string) {
  const said = (one: Tag): Tag & { label: string } => ({ ...one, ...one.attrs, label: text(one.inner) });
  return {
    markup,
    text: text(markup),
    attributes: attributes(markup),
    buttons: elements(markup, "button").map(said),
    links: elements(markup, "a").map(said),
    forms: elements(markup, "form").map((one): Tag & { sent: Record<string, unknown> } => ({ ...one, ...one.attrs, sent: sent(one) })),
    copies: attributes(markup)
      .filter((one) => one.name === "data-copy-text")
      .map((one) => one.value),
    // A box of text is read as it stands: its line breaks are the text's own.
    pre: elements(markup, "pre").map((one) => decoded(one.inner)),
  };
}

/** The element of a tag that holds a text, with what stands in it up to its closing tag: one item of a list. */
export function holding(markup: string, tag: string, needle: string): Tag | undefined {
  const at = markup.indexOf(needle);
  const opens = markup.lastIndexOf(`<${tag}`, at);
  if (at === -1 || opens === -1) return undefined;
  const opened = markup.indexOf(">", opens);
  const closes = markup.indexOf(`</${tag}>`, at);
  return {
    name: tag,
    at: opens,
    attrs: attributesOf(markup.slice(opens + tag.length + 1, opened)),
    inner: markup.slice(opened + 1, closes === -1 ? markup.length : closes),
  };
}
