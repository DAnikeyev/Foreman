/**
 * A page of fakes around the page's shell. The shell is plain JavaScript that the compiler does
 * not read: it is loaded by its address and taken as the shape the architecture document writes
 * (§7.2). The document is the real skeleton, with its two placeholders filled as the server fills
 * them, and the env is read from its meta tags as the shell's boot block reads it.
 */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FakeDocument } from "./fake-document.ts";
import type { FakeEvent } from "./fake-document.ts";
import { FakeElement } from "./fake-element.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The folder of the page's static files. */
export const web = resolve(here, "..", "..", "..", "src", "web");
/** The skeleton as the files hold it. */
export const skeleton: string = await readFile(join(web, "index.html"), "utf8");

/** A token of the test, and a header that is not the one the company file names by default: the page reads both from its meta tags. */
export const TOKEN = "the-token-of-the-test";
export const TOKEN_HEADER = "X-Page-Token";

/** The skeleton as the server sends it. */
export function served(token: string = TOKEN, tokenHeader: string = TOKEN_HEADER): string {
  return skeleton.replaceAll("__FOREMAN_TOKEN_HEADER__", tokenHeader).replaceAll("__FOREMAN_TOKEN__", token);
}

/** The export of the shell, as the contract writes it. */
export interface Shell {
  start(): void;
  load(): Promise<void>;
  render(state: object): void;
  act(element: unknown): Promise<void>;
  openDrawer(path: string): Promise<void>;
  closeDrawer(): void;
  connected(): boolean;
}

/** An answer of the server: a body with its status, or a refusal. */
export interface Answer {
  body?: unknown;
  status?: number;
  /** Sent as it is, so that it is not JSON. */
  raw?: string;
  /** The fetch itself fails: the server cannot be reached. */
  reject?: Error;
  /** The answer waits for this before it comes. */
  wait?: Promise<void>;
}

/** One call of the page to the server. */
export interface Call {
  path: string;
  method: string;
  headers: Record<string, string>;
  /** The text sent; null when nothing was. */
  body: string | null;
}

/** The live stream as the page joins it. The tests open it, send a change or drop it. */
export class FakeStream {
  static readonly all: FakeStream[] = [];
  readonly url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly listeners: Record<string, (() => void)[]> = {};

  constructor(url: string) {
    this.url = url;
    FakeStream.all.push(this);
  }

  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  /** The server said hello: the stream is open. */
  hello(): void {
    this.onopen?.();
  }

  /** Something changed. */
  change(): void {
    for (const listener of this.listeners.change ?? []) listener();
  }

  /** The stream broke. The browser joins again by itself; the tests do not. */
  drop(): void {
    this.onerror?.();
  }
}

/** The shell of the files, taken as the shape of the contract. */
async function loadShell(): Promise<(env: object) => Shell> {
  const module = (await import(pathToFileURL(join(web, "shell.js")).href)) as { createShell(env: object): Shell };
  return module.createShell;
}

export class Page {
  readonly document: FakeDocument;
  readonly shell: Shell;
  readonly calls: Call[] = [];
  /** Every text `confirm` was asked, the oldest first. */
  readonly confirmations: string[] = [];
  /** Every text the clipboard was given. */
  readonly copied: string[] = [];
  /** What `${method} ${path}` answers. A GET of the state answers `state`, a POST nothing names answers `{ ok: true }` and a GET nothing names is a 404. */
  readonly answers: Record<string, Answer> = {};
  /** What `/api/state` answers now. A test changes it. */
  state: object = { cards: [] };
  /** What `confirm` answers. */
  answer: boolean = true;
  /** Every wait the shell asked for, in ms, in order. */
  readonly waits: number[] = [];
  private readonly timers: { at: number; fn: () => void }[] = [];
  private readonly streamsBefore: number = FakeStream.all.length;
  private clock: number = 0;

  private constructor(document: FakeDocument, createShell: (env: object) => Shell, clipboard: "ok" | "refuses" | "mute" | undefined) {
    this.document = document;
    const meta = (name: string): string => document.querySelector(`meta[name="${name}"]`)?.content ?? "";
    const writeText = async (text: string): Promise<void> => {
      if (clipboard === "refuses") throw new Error("the browser kept the clipboard");
      this.copied.push(text);
    };
    this.shell = createShell({
      document,
      token: meta("foreman-token"),
      tokenHeader: meta("foreman-token-header"),
      EventSource: FakeStream,
      // A clipboard is given as one that writes, one that refuses, or one that cannot write at all.
      ...(clipboard === undefined ? {} : { clipboard: clipboard === "mute" ? {} : { writeText } }),
      confirm: (text: string): boolean => {
        this.confirmations.push(text);
        return this.answer;
      },
      setTimeout: (fn: () => void, ms: number): number => {
        this.waits.push(ms);
        this.timers.push({ at: this.clock + ms, fn });
        return this.timers.length;
      },
      fetch: async (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
        const method = init.method ?? "GET";
        this.calls.push({ path, method, headers: { ...init.headers }, body: init.body ?? null });
        const answer: Answer =
          this.answers[`${method} ${path}`] ??
          (method === "GET" && path === "/api/state"
            ? { body: this.state }
            : method === "POST"
              ? { body: { ok: true } }
              : { status: 404, body: { error: `nothing is at ${path}` } });
        if (answer.wait !== undefined) await answer.wait;
        if (answer.reject !== undefined) throw answer.reject;
        return {
          ok: (answer.status ?? 200) < 400,
          status: answer.status ?? 200,
          json: async (): Promise<unknown> => {
            if (answer.raw !== undefined) throw new SyntaxError(answer.raw);
            return JSON.parse(JSON.stringify(answer.body ?? null));
          },
        };
      },
    });
  }

  /** A page on the real skeleton, with the shell on it and nothing started. `clipboard` tells what the browser gives: none, one that writes, one that refuses, or one that cannot write. */
  static async open(options: { token?: string; tokenHeader?: string; clipboard?: "ok" | "refuses" | "mute" } = {}): Promise<Page> {
    return new Page(new FakeDocument(served(options.token, options.tokenHeader)), await loadShell(), options.clipboard);
  }

  /** What the page does at its start; what it asked is settled. */
  async start(): Promise<void> {
    this.shell.start();
    await this.settle();
  }

  /** Lets what the shell began run out: its promises, then turns of the loop. */
  async settle(): Promise<void> {
    for (let turn = 0; turn < 4; turn += 1) await new Promise<void>((done) => setImmediate(done));
  }

  /** Moves the clock and runs what is due. */
  async advance(ms: number): Promise<void> {
    this.clock += ms;
    const due = this.timers.filter((one) => one.at <= this.clock).sort((a, b) => a.at - b.at);
    for (const timer of due) {
      this.timers.splice(this.timers.indexOf(timer), 1);
      timer.fn();
    }
    await this.settle();
  }

  /** A click on an element, and what the browser makes of it when the click was not stopped: a submit button submits its form. */
  async click(target: FakeElement | null): Promise<FakeEvent> {
    if (target === null) throw new Error("there is nothing to click");
    const event = this.document.dispatch("click", target);
    if (!event.defaultPrevented && target.type === "submit" && target.form !== null) this.document.dispatch("submit", target.form);
    await this.settle();
    return event;
  }

  /** A form given to the page, as the Enter key does. */
  async submit(form: FakeElement): Promise<FakeEvent> {
    const event = this.document.dispatch("submit", form);
    await this.settle();
    return event;
  }

  /** The calls of a method: to a path, or to every path when none is given. */
  asked(method: string, path?: string): Call[] {
    return this.calls.filter((one) => one.method === method && (path === undefined || one.path === path));
  }

  /** The live stream the page joined. */
  stream(): FakeStream {
    const mine = FakeStream.all[this.streamsBefore];
    if (mine === undefined) throw new Error("the page joined no stream");
    return mine;
  }

  byId(id: string): FakeElement {
    const element = this.document.getElementById(id);
    if (element === null) throw new Error(`the page has no #${id}`);
    return element;
  }

  /** The section of a card. */
  card(id: string): FakeElement | null {
    return this.byId("cards").children.find((one) => one.getAttribute("data-card") === id) ?? null;
  }

  /** The block of a card that receives what the server rendered. */
  body(id: string): FakeElement | null {
    return this.card(id)?.children[1] ?? null;
  }

  /** The first element a selector names in the block of a card. */
  inCard(id: string, selector: string): FakeElement {
    const found = this.body(id)?.querySelector(selector);
    if (found === null || found === undefined) throw new Error(`there is no ${selector} in the card ${id}`);
    return found;
  }

  /** The lines among the toasts, the oldest first. */
  toastLines(): FakeElement[] {
    return this.byId("toasts").children;
  }

  toasts(): string[] {
    return this.toastLines().map((one) => one.textContent);
  }

  /** How many times a block was given new content. */
  rewrites(block: FakeElement | null): number {
    return this.document.writes.filter((one) => one.element === block).length;
  }
}
