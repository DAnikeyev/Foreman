// The kernel module `usage` (§6.15, §6.11): the cost of the work, so that it is seen per job and
// not guessed. The slice adds the sums of the last seven days to the state document, where any card
// and the page can read them, and the card draws them: in all, by role and by worker. The area of
// the usage does the summing (§7.9); nothing is summed twice.

import type { CardContext, Html, MainCard, StateSlice } from "../../http/index.ts";
import type { UsageGroup, UsageSummary } from "../../usage/index.ts";
import { usageSummary } from "../../usage/index.ts";
import { html } from "../html.ts";
import type { Module } from "../types.ts";
import { lasted, NOTHING, page } from "./parts.ts";

/** How many days the sums cover. */
const DAYS = 7;

/** The id of the slice, which is the key it adds to the state document (§6.19). */
const SLICE = "usage";

/** Whether what a card was given under the key of the slice is a summary: a card is given slices it did not make. */
function summary(value: unknown): UsageSummary | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const given = value as Partial<UsageSummary>;
  return typeof given.attempts === "number" && Array.isArray(given.byRole) && Array.isArray(given.byWorker) ? (value as UsageSummary) : undefined;
}

/** The outcomes of §6.11, in their order: how many attempts ended each way. */
function outcomes(sum: UsageSummary): string {
  return Object.entries(sum.byOutcome)
    .map(([outcome, count]) => `${outcome} ${count}`)
    .join(", ");
}

/** A breakdown of the sums: a role a line, or a worker a line, the most used first. */
function table(groups: readonly UsageGroup[], what: string): Html {
  if (groups.length === 0) return html`<p class="small muted">No ${what} made an attempt that ended.</p>`;
  return html`<table>
    <thead><tr><th>${what}</th><th>Attempts</th><th>Prompt characters</th><th>Wall time</th></tr></thead>
    <tbody>${groups.map((group) => html`<tr><td>${group.key}</td><td>${group.attempts}</td><td>${group.promptChars}</td><td>${lasted(group.wallMs) || "0 ms"}</td></tr>`)}</tbody>
  </table>`;
}

function body(context: CardContext): Html {
  const sum = summary(context.slices[SLICE]);
  return html`<p>The last ${DAYS} days${sum === undefined ? NOTHING : html`: ${sum.attempts} attempt(s), ${outcomes(sum)}`}.</p>
    <h3>In all</h3>
    ${
      sum === undefined
        ? html`<p class="small muted">The slice "${SLICE}" is not registered, so nothing is summed here.</p>`
        : html`<p class="small">${sum.promptChars} prompt characters read, once for each attempt. ${lasted(sum.wallMs) || "0 ms"} of work with a worker.</p>`
    }
    <h3>By role</h3>
    ${table(sum?.byRole ?? [], "role")}
    <h3>By worker</h3>
    ${table(sum?.byWorker ?? [], "worker")}`;
}

const card: MainCard = { slot: "main", id: "usage", title: "Usage", order: 70, render: (context) => page(body(context)) };

/** The slice `usage` of the module `usage`: a `UsageSummary` of the last seven days. */
const slice: StateSlice = { id: SLICE, read: ({ ctx }) => usageSummary(ctx, { days: DAYS }) };

export const usage: Module = { id: "usage", title: "Usage", cards: [card], slices: [slice] };
