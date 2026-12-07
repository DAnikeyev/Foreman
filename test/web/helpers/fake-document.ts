/**
 * A document for the tests: what the shell touches of a page, and nothing more. It is built from
 * the page's markup, and it keeps every innerHTML the page was given.
 */
import { parseHtml, type ParsedNode } from "./html.ts";
import { FakeElement, FakeText, type FakeNode } from "./fake-element.ts";

export interface FakeEvent {
  type: string;
  target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}

export class FakeDocument {
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  /** The element that has the focus: the body when none has. */
  activeElement: FakeElement | null = null;
  /** Every innerHTML the page was given, the oldest first: what a test reads to see that only the server's html went in. */
  readonly writes: { element: FakeElement; html: string }[] = [];
  private readonly listeners: Record<string, ((event: FakeEvent) => void)[]> = {};

  constructor(markup: string) {
    const root = new FakeElement(this, "#root");
    for (const node of parseHtml(markup)) root.appendChild(this.node(node));
    const within = (selector: string): FakeElement => root.querySelector(selector) ?? new FakeElement(this, "missing");
    this.documentElement = within("html");
    this.head = within("head");
    this.body = within("body");
    this.activeElement = this.body;
  }

  /** A tree read from markup, as nodes of this document. */
  node(parsed: ParsedNode): FakeNode {
    if (parsed.kind === "text") return new FakeText(parsed.text);
    const element = new FakeElement(this, parsed.name);
    Object.assign(element.attrs, parsed.attrs);
    for (const child of parsed.children) element.appendChild(this.node(child));
    return element;
  }

  getElementById(id: string): FakeElement | null {
    return this.documentElement.descendants().find((one) => one.id === id) ?? null;
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag.toLowerCase());
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }
  querySelector(selector: string): FakeElement | null {
    return this.documentElement.matches(selector) ? this.documentElement : this.documentElement.querySelector(selector);
  }
  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  /** An event raised on the document, as one that bubbled up from `target` would reach it. A node taken out of the page is reached by none, as in the browser. */
  dispatch(type: string, target: FakeElement): FakeEvent {
    const event: FakeEvent = {
      type,
      target,
      defaultPrevented: false,
      preventDefault(): void {
        this.defaultPrevented = true;
      },
    };
    for (const listener of target.isConnected ? this.listeners[type] ?? [] : []) listener(event);
    return event;
  }
}
