// The kernel module `events` (§6.15): the log, newest first. Every change writes one line in the
// transaction that made it (§6.24), so the log is what truly happened, and this card is where the
// operator reads it. The state holds the newest two hundred; the lines of one job and of one run
// are read from the log itself on their drawers.

import { getEvent } from "../../core/index.ts";
import type { EventRow } from "../../core/index.ts";
import type { CardContext, DrawerCard, DrawerContext, Html, MainCard } from "../../http/index.ts";
import { html } from "../html.ts";
import type { Module } from "../types.ts";
import { eventItem, eventLine, page } from "./parts.ts";

function body(context: CardContext): Html {
  const { events } = context.state;
  if (events.length === 0) return html`<p>Nothing is in the log yet.</p>`;
  return html`<div class="scroll"><ol class="list">${events.map(eventItem)}</ol></div>`;
}

/** One event whole: its line, and what it carries. */
function drawerBody({ item }: DrawerContext): Html {
  const event = item as EventRow;
  return html`<p>${eventLine(event)}</p>
    <h3>What it carries</h3>
    <pre>${event.data === null ? "Nothing." : JSON.stringify(event.data, null, 2)}</pre>`;
}

const card: MainCard = { slot: "main", id: "events", title: "Events", order: 80, render: (context) => page(body(context)) };

const eventDrawer: DrawerCard = {
  slot: "drawer",
  kind: "event",
  // An id that is not a number is no event: it is looked for as none, and never bound to the ledger.
  load: (ctx, id) => (/^\d+$/.test(id) ? getEvent(ctx.ledger, Number(id)) : undefined),
  title: (item) => `Event ${(item as EventRow).id}`,
  render: (context) => page(drawerBody(context)),
};

export const events: Module = { id: "events", title: "Events", cards: [card, eventDrawer] };
