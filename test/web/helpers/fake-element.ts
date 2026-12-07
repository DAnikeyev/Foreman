/**
 * An element of the fake document, and what it shares with the browser where the shell leans on
 * it: a control that was changed keeps the change apart from what its markup came with, a node
 * taken out of the tree takes the focus with it, and an innerHTML that is set rebuilds what was there.
 */
import { matchesTag, parseHtml } from "./html.ts";
import type { ParsedNode } from "./html.ts";
import type { FakeDocument } from "./fake-document.ts";

/** What a form lists in its `elements`. */
const FIELDS = new Set(["input", "select", "textarea", "button", "fieldset", "output"]);
/** The inputs that have no caret. */
const NO_CARET = new Set(["button", "submit", "reset", "hidden", "file", "image", "range", "color", "checkbox", "radio"]);

export class FakeNode {
  parentNode: FakeElement | null = null;
}

export class FakeText extends FakeNode {
  readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }
}

/** The select an option is in. */
function selectOf(option: FakeElement): FakeElement | null {
  for (let node = option.parentNode; node !== null; node = node.parentNode) if (node.tag === "select") return node;
  return null;
}

/** Whether a control has a caret: a textarea, or an input that is not of a kind without one. */
const hasCaret = (control: FakeElement): boolean =>
  control.tag === "textarea" || (control.tag === "input" && !NO_CARET.has(control.type ?? "text"));

export class FakeElement extends FakeNode {
  readonly tag: string;
  readonly doc: FakeDocument;
  readonly attrs: Record<string, string> = {};
  readonly childNodes: FakeNode[] = [];
  scrollTop = 0;
  scrollLeft = 0;
  /** Where the selection is, in a control that has a caret; null elsewhere. */
  selectionStart: number | null = null;
  selectionEnd: number | null = null;
  /** The options the shell gave `focus`. */
  focusOptions: unknown = null;
  /** What was changed by hand, apart from what the markup came with. */
  private changed: { value?: string; ticked?: boolean } = {};

  constructor(doc: FakeDocument, tag: string) {
    super();
    this.doc = doc;
    this.tag = tag;
  }

  get tagName(): string {
    return this.tag.toUpperCase();
  }
  get id(): string {
    return this.attrs.id ?? "";
  }
  get className(): string {
    return this.attrs.class ?? "";
  }
  set className(value: string) {
    this.attrs.class = value;
  }
  /** The content of a meta tag. */
  get content(): string {
    return this.attrs.content ?? "";
  }
  get hidden(): boolean {
    return this.hasAttribute("hidden");
  }
  set hidden(on: boolean) {
    this.toggle("hidden", on);
  }
  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  /** The name a control sends under. */
  get name(): string {
    return this.attrs.name ?? "";
  }
  hasAttribute(name: string): boolean {
    return Object.hasOwn(this.attrs, name.toLowerCase());
  }
  getAttribute(name: string): string | null {
    return this.attrs[name.toLowerCase()] ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name.toLowerCase()] = String(value);
  }
  removeAttribute(name: string): void {
    delete this.attrs[name.toLowerCase()];
  }
  private toggle(name: string, on: boolean): void {
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
  }

  /** Of an input what its markup says, or `text`. Of the others what the browser says: of a button `submit` by default, of a textarea `text`, of a select `select-one` or `select-multiple`. */
  get type(): string | undefined {
    if (this.tag === "button") return (this.attrs.type ?? "submit").toLowerCase();
    if (this.tag === "input") return (this.attrs.type ?? "text").toLowerCase();
    if (this.tag === "textarea") return "text";
    if (this.tag === "select") return this.multiple ? "select-multiple" : "select-one";
    return undefined;
  }
  /** Of a select the first option chosen; of anything else what was written in it, or what its markup came with. */
  get value(): string {
    if (this.tag === "select") return this.selectedOptions[0]?.value ?? "";
    return this.changed.value ?? this.defaultValue;
  }
  set value(text: string) {
    if (this.tag === "select") {
      for (const option of this.options) option.selected = option.value === text;
    } else this.changed.value = String(text);
  }
  get defaultValue(): string {
    if (this.tag === "textarea") return this.textContent;
    if (this.tag === "option") return this.attrs.value ?? this.textContent.trim();
    return this.type === "checkbox" || this.type === "radio" ? this.attrs.value ?? "on" : this.attrs.value ?? "";
  }
  /** Whether the markup ticked a checkbox or a radio, as `defaultChecked` says in the browser. */
  get defaultChecked(): boolean {
    return this.hasAttribute("checked");
  }
  /** Whether the markup chose an option, as `defaultSelected` says in the browser. */
  get defaultSelected(): boolean {
    return this.hasAttribute("selected");
  }
  /** Of a checkbox or a radio whether it is ticked. To tick a radio is to untick the others of its group. */
  get checked(): boolean {
    return this.changed.ticked ?? this.hasAttribute("checked");
  }
  set checked(on: boolean) {
    // A radio's group is every radio of its form that sends under the same name.
    if (on && this.type === "radio") {
      for (const other of this.doc.querySelectorAll('input[type="radio"]')) {
        if (other !== this && other.name === this.name && other.form === this.form) other.changed.ticked = false;
      }
    }
    this.changed.ticked = on;
  }
  /** Of an option, whether it is chosen. A select that takes one chooses its first option when its markup chose none. */
  get selected(): boolean {
    if (this.changed.ticked !== undefined) return this.changed.ticked;
    const select = selectOf(this);
    if (select === null || select.multiple) return this.hasAttribute("selected");
    const chosen = (option: FakeElement): boolean => option.changed.ticked === true || option.hasAttribute("selected");
    return select.options.some(chosen) ? this.hasAttribute("selected") : select.options[0] === this;
  }
  set selected(on: boolean) {
    const select = selectOf(this);
    if (on && select !== null && !select.multiple) for (const other of select.options) other.changed.ticked = false;
    this.changed.ticked = on;
  }
  get multiple(): boolean {
    return this.hasAttribute("multiple");
  }
  get options(): FakeElement[] {
    return this.descendants().filter((one) => one.tag === "option");
  }
  get selectedOptions(): FakeElement[] {
    return this.options.filter((option) => option.selected);
  }

  /** Whether the element stands in the document: a node taken out of the tree owns no form, as in the browser. */
  get isConnected(): boolean {
    for (let node: FakeElement | null = this; node !== null; node = node.parentNode) if (node === this.doc.documentElement) return true;
    return false;
  }
  /** The form a control belongs to: the nearest form around it, while the control is in the document. */
  get form(): FakeElement | null {
    return FIELDS.has(this.tag) && this.isConnected ? this.closest("form") : null;
  }
  get elements(): FakeElement[] {
    return this.descendants().filter((one) => FIELDS.has(one.tag));
  }
  /** Puts every control of the form back to what its markup came with, and the options of its selects to the markup's choice. */
  reset(): void {
    for (const control of this.elements) control.changed = {};
    for (const option of this.descendants()) if (option.tag === "option") option.changed = {};
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }
  get lastElementChild(): FakeElement | null {
    const children = this.children;
    return children[children.length - 1] ?? null;
  }
  get textContent(): string {
    return this.childNodes.map((node) => (node instanceof FakeElement ? node.textContent : (node as FakeText).text)).join("");
  }
  set textContent(text: string) {
    this.clear();
    if (text !== "") this.appendChild(new FakeText(text));
  }
  /** The page gives a block new content: the write is kept, and what was there is rebuilt from the markup. */
  set innerHTML(html: string) {
    this.doc.writes.push({ element: this, html });
    this.clear();
    for (const node of parseHtml(html)) this.appendChild(this.doc.node(node));
  }

  /** Every element under this one, each before its children. */
  descendants(out: FakeElement[] = []): FakeElement[] {
    for (const node of this.childNodes) {
      if (node instanceof FakeElement) {
        out.push(node);
        node.descendants(out);
      }
    }
    return out;
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter((one) => one.matches(selector));
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  matches(selector: string): boolean {
    return matchesTag({ name: this.tag, attrs: this.attrs }, selector);
  }
  closest(selector: string): FakeElement | null {
    for (let node: FakeElement | null = this; node !== null; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  contains(node: FakeNode | null): boolean {
    for (let at = node; at !== null; at = at.parentNode) if (at === this) return true;
    return false;
  }

  appendChild(node: FakeNode): FakeNode {
    node.parentNode?.takeOut(node);
    this.childNodes.push(node);
    node.parentNode = this;
    return node;
  }
  append(...nodes: FakeNode[]): void {
    for (const node of nodes) this.appendChild(node);
  }
  insertBefore(node: FakeNode, before: FakeNode | null): FakeNode {
    node.parentNode?.takeOut(node);
    const at = before === null ? -1 : this.childNodes.indexOf(before);
    this.childNodes.splice(at === -1 ? this.childNodes.length : at, 0, node);
    node.parentNode = this;
    return node;
  }
  remove(): void {
    this.parentNode?.takeOut(this);
  }
  /** Takes a node out, and with it the focus of anything under it: the browser gives that to the body. */
  private takeOut(node: FakeNode): void {
    if (node === this.doc.activeElement || (node instanceof FakeElement && node.contains(this.doc.activeElement))) {
      this.doc.activeElement = this.doc.body;
    }
    const at = this.childNodes.indexOf(node);
    if (at !== -1) this.childNodes.splice(at, 1);
    node.parentNode = null;
  }
  private clear(): void {
    for (const node of [...this.childNodes]) this.takeOut(node);
  }

  focus(options?: unknown): void {
    this.doc.activeElement = this;
    this.focusOptions = options ?? null;
    // The browser puts the caret at the end of what a field holds.
    if (hasCaret(this)) this.selectionStart = this.selectionEnd = this.value.length;
  }
  select(): void {
    this.focus();
    this.selectionStart = 0;
    this.selectionEnd = this.value.length;
  }
  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}
