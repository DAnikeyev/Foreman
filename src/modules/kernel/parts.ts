// The pieces every card of the kernel is built of: how a moment and a time are said, how a status
// is shown, and how a control of the page asks for what it asks (§6.15). A card takes action only
// through the attributes the page knows, so each of them is written here once and right: a path
// that is not one of this page is never put into an attribute, and a control that would ask for
// nothing is not drawn.

import { query } from "../../core/index.ts";
import type { Ctx, EventRow } from "../../core/index.ts";
import type { Html } from "../../http/index.ts";
import { html, isPagePath } from "../html.ts";

/** The name the page leases under (§5): a job taken on the page is with the worker "page". */
export const PAGE = "page";

/** The HTML of a card as the server and the page read it: a string and nothing else. */
export function page(markup: Html): Html {
  return String(markup) as Html;
}

/** Markup that says nothing. */
export const NOTHING: Html = html``;

/** A moment as the ledger keeps it, as a person reads it: `2026-01-15 09:00Z`. A text of another shape is shown as it is, and nothing as nothing. */
export function moment(at: string | null | undefined): string {
  const kept = typeof at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at);
  return kept ? `${at.slice(0, 10)} ${at.slice(11, 16)}Z` : at ?? "";
}

/** A time in ms, in words: `340 ms`, `12 s`, `3 min 4 s`, `2 h 5 min`. Empty when there is none to say. */
export function lasted(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** A status word in the tone the style sheet gives it (§7.2). The word is the ledger's: it is escaped, so it names a class and nothing more. */
export function pill(word: string, text?: string): Html {
  return html`<span class="pill ${word}">${text ?? word}</span>`;
}

/** The address of the page that names these parts, each as one word of an address. A colon is kept as it is written, as in the id of a role's timer: it is a character an address carries, and the page reads it back as the same. Undefined when a part cannot be named, as an id changed by hand: no control is drawn for it. */
export function at(...parts: string[]): string | undefined {
  try {
    const path = `/${parts.map((part) => encodeURIComponent(part).replace(/%3A/gi, ":")).join("/")}`;
    return isPagePath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

/** What a control of the page asks: where it POSTs, and what follows an ok answer (§6.15). */
export interface Ask {
  path: string;
  /** The JSON object sent; `{}` when left out. */
  body?: Record<string, unknown>;
  /** The path in the answer whose value is copied once the answer is ok. */
  copy?: string;
  toast?: string;
  /** Asks first; a no sends nothing. */
  confirm?: string;
}

/** The attributes the page acts on, for a POST. The body is escaped like any interpolation: the page reads the attribute back as the JSON it was. This is the one place a path enters an attribute that makes the page POST, so a path that is not one of this page is never the one written. */
export function asking(ask: Ask): Html {
  const path = isPagePath(ask.path) ? ask.path : "#";
  const body = ask.body === undefined ? NOTHING : html` data-body="${JSON.stringify(ask.body)}"`;
  const copy = ask.copy === undefined ? NOTHING : html` data-copy-path="${ask.copy}"`;
  const toast = ask.toast === undefined ? NOTHING : html` data-toast="${ask.toast}"`;
  const confirm = ask.confirm === undefined ? NOTHING : html` data-confirm="${ask.confirm}"`;
  return html` data-post="${path}"${body}${copy}${toast}${confirm}`;
}

/** A button that POSTs. It never submits a form it may stand in: the page acts on it at its click. Nothing is drawn for a path that is not one of this page: a control that would ask for nothing is not a control. */
export function button(label: string, ask: Ask, ...looks: string[]): Html {
  if (!isPagePath(ask.path)) return NOTHING;
  return html`<button type="button"${looks.length === 0 ? NOTHING : html` class="${looks.join(" ")}"`}${asking(ask)}>${label}</button>`;
}

/** A button that opens the drawer of one item (§6.15); undefined when the item cannot be named. */
export function opener(kind: string, id: string, label = "Open"): Html | undefined {
  const path = at("api", "drawer", kind, id);
  return path === undefined ? undefined : html`<button type="button" class="small" data-drawer="${path}">${label}</button>`;
}

/** A line of controls; what is not there is left out, and a line with nothing in it says so or says nothing. Each stands apart in the markup, as it stands apart on the page. */
export function buttons(items: readonly (Html | undefined | false)[], none?: string): Html {
  const there = items.filter((one): one is Html => one !== undefined && one !== false);
  if (there.length === 0) return none === undefined ? NOTHING : html`<p class="small muted">${none}</p>`;
  return html`<div class="buttons">${joined(there, "\n")}</div>`;
}

/** The opening of a form that POSTs to `ask.path` with its fields (§6.15). */
export function form(ask: Ask): Html {
  return html`<form${asking(ask)}>`;
}

/** Markup items with a text between them, as a list of controls stands in a sentence. The items are what the card made; the text between is escaped like any text. */
export function joined(items: readonly Html[], between: string): Html {
  return html`${items.flatMap((item, at) => (at === 0 ? [item] : [between, item]))}`;
}

const EVENT_COLUMNS = "id, at, kind, message, jobId, runId, data";

/** The events of one job, or of one run, oldest first. They are read from the log itself: nothing is removed from it (§6.24), and the newest two hundred of the state may have left an old item behind. */
export function eventsOf(ctx: Ctx, column: "jobId" | "runId", id: string, most = 100): EventRow[] {
  const rows = query(ctx.ledger, `SELECT ${EVENT_COLUMNS} FROM events WHERE ${column} = ? ORDER BY id DESC LIMIT ?`, [id, most]);
  return rows.map(toEvent).reverse();
}

function toEvent(row: Record<string, unknown>): EventRow {
  let data: unknown = null;
  if (typeof row.data === "string") {
    try {
      data = JSON.parse(row.data);
    } catch {
      // Written by hand, and not JSON: it reads as no data, as the log's own reading has it.
    }
  }
  return {
    id: Number(row.id),
    at: String(row.at),
    kind: String(row.kind),
    message: String(row.message),
    jobId: typeof row.jobId === "string" ? row.jobId : null,
    runId: typeof row.runId === "string" ? row.runId : null,
    data,
  };
}

/** An event as a line: its number (its drawer), when, its kind, what it says, and the job and the run it is about. */
export function eventLine(event: EventRow): Html {
  const id = String(event.id);
  return html`${opener("event", id, id)} <span class="nowrap mono small">${moment(event.at)}</span> <span class="mono small">${event.kind}</span><br />${event.message}${
    event.jobId === null ? NOTHING : html` ${opener("job", event.jobId, event.jobId)}`
  }${event.runId === null ? NOTHING : html` ${opener("run", event.runId, event.runId)}`}`;
}

/** An event as an item of a list. */
export function eventItem(event: EventRow): Html {
  return html`<li>${eventLine(event)}</li>`;
}
