// The kernel module `timers` (§6.15): every timer of the company, the routine and a module's with
// those of the roles. A timer starts off and runs by itself only when the operator turns it on
// (§6.4.7); here it is turned on and off, its spec is set, and it is fired by hand.

import { createTimers } from "../../timers/index.ts";
import type { TimerRow } from "../../timers/index.ts";
import type { CardContext, DrawerCard, DrawerContext, Html, MainCard } from "../../http/index.ts";
import { html } from "../html.ts";
import { timerControls, timerFacts } from "./lines.ts";
import type { Module } from "../types.ts";
import { moment, NOTHING, opener, page } from "./parts.ts";

/** What is said of a timer and what the operator does with it; the heading is the card's and the drawer's own. */
function rest(row: TimerRow): Html {
  return html`${timerFacts(row)}
    ${timerControls(row.id, row, true)}`;
}

/** The heading of a timer; on the card it carries the way to its drawer, which shows what is kept of the timer. */
function heading(row: TimerRow, way: Html): Html {
  return html`<h3>${row.title} <span class="mono small">${row.id}</span>${way}</h3>`;
}

function body(context: CardContext): Html {
  const { timers } = context.state;
  if (timers.length === 0) return html`<p>No timer is registered: the routine and a schedule for each role are registered when the server starts.</p>`;
  return html`<div class="scroll"><ul class="list">${timers.map((row) => html`<li>${heading(row, html` ${opener("timer", row.id)}`)}${rest(row)}</li>`)}</ul></div>`;
}

function drawerBody({ item }: DrawerContext): Html {
  const row = item as TimerRow;
  return html`${heading(row, NOTHING)}
    ${rest(row)}
    <h3>What is kept of it</h3>
    <p class="small">Changed ${moment(row.updatedAt) || "never"}.${row.lastFiredKey === null ? NOTHING : html` The moment that fired last was due at ${moment(row.lastFiredKey)}.`}</p>`;
}

const card: MainCard = { slot: "main", id: "timers", title: "Timers", order: 60, render: (context) => page(body(context)) };

const timerDrawer: DrawerCard = {
  slot: "drawer",
  kind: "timer",
  load: (ctx, id) => createTimers(ctx).get(id),
  title: (item) => {
    const row = item as TimerRow;
    return `${row.title} (${row.id})`;
  },
  render: (context) => page(drawerBody(context)),
};

export const timers: Module = { id: "timers", title: "Timers", cards: [card, timerDrawer] };
