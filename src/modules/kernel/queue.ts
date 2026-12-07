// The kernel module `queue` (§6.15): the ticks. They are rows of the one queue, as the tasks are
// (§6.2.1), and this card is only a view of them: what the pipeline put there, who holds it, and
// how the last ones ended. The board is where the operator acts on a job; here a tick is read, and
// taken by hand when nobody comes for it.

import type { CardContext, Html, MainCard } from "../../http/index.ts";
import type { JobView } from "../../jobs/index.ts";
import { html } from "../html.ts";
import { jobItem, NO_HOLD } from "./lines.ts";
import type { Module } from "../types.ts";
import { page } from "./parts.ts";

/** How many ticks that ended the card lists (§6.15). */
const ENDED = 20;

function list(ticks: readonly JobView[], now: string, none: string): Html {
  return ticks.length === 0 ? html`<p class="small muted">${none}</p>` : html`<ul class="jobs">${ticks.map((tick) => jobItem(tick, now, NO_HOLD))}</ul>`;
}

function body(context: CardContext): Html {
  const { jobs, now } = context.state;
  const ticks = jobs.filter((job) => job.kind === "tick");
  // The state lists the open jobs in the order of the board and the ended ones newest first (§6.19).
  const leased = ticks.filter((job) => job.status === "leased");
  const queued = ticks.filter((job) => job.status === "queued");
  const ended = ticks.filter((job) => job.status !== "leased" && job.status !== "queued").slice(0, ENDED);
  return html`<h3>With a worker (${leased.length})</h3>
    ${list(leased, now, "No tick is with a worker.")}
    <h3>Waiting for one (${queued.length})</h3>
    ${list(queued, now, "No tick waits: a stage of a run puts its tick here when it starts.")}
    <h3>The last ${ENDED} that ended (${ended.length})</h3>
    ${list(ended, now, "No tick has ended yet.")}`;
}

const card: MainCard = { slot: "main", id: "queue", title: "Tick queue", order: 40, render: (context) => page(body(context)) };

export const queue: Module = { id: "queue", title: "Tick queue", cards: [card] };
