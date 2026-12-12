// The kernel module `usage` (§6.15, §6.11): the cost of the work, so that it is seen per job and
// not guessed. The slice adds the sums of the last seven days to the state document, where any card
// and the page can read them, and the card draws them: in all, by role and by worker. What the
// kernel measured and what the workers reported are drawn apart, each on its own lines, and never
// in one sum. The area of the usage does the summing (§7.9); nothing is summed twice.

import type { CardContext, Html, MainCard, StateSlice } from "../../http/index.ts";
import type { ReportedSum, UsageByModel, UsageGroup, UsageSummary } from "../../usage/index.ts";
import { usageSummary } from "../../usage/index.ts";
import { html } from "../html.ts";
import type { Module } from "../types.ts";
import { lasted, NOTHING, page } from "./parts.ts";

/** How many days the sums cover. */
const DAYS = 7;

/** The id of the slice, which is the key it adds to the state document (§6.19). */
const SLICE = "usage";

/** A report of nothing, for a state document that holds none: written before the workers could report. */
const NO_REPORT: ReportedSum = { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null };

/** Whether what a card was given under the key of the slice is a summary: a card is given slices it did not make. */
function summary(value: unknown): UsageSummary | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const given = value as Partial<UsageSummary>;
  return typeof given.attempts === "number" && Array.isArray(given.byRole) && Array.isArray(given.byWorker) ? (value as UsageSummary) : undefined;
}

/** What the reports of a sum are to the card: those the slice holds, and none where it holds none of that shape. */
function reports(sum: UsageSummary): ReportedSum {
  return typeof sum.reported === "object" && sum.reported !== null ? sum.reported : NO_REPORT;
}

/** The models of a summary, where it holds them. */
function models(sum: UsageSummary): UsageByModel[] {
  return Array.isArray(sum.byModel) ? sum.byModel : [];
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

/** A count that nobody reported: a dash, and never a zero, which would say that a worker gave one. */
const none: Html = html`<span class="muted">—</span>`;

/** What the workers of each group reported, the groups that reported something: its own table, under its own heading. A group by model is itself a report's sum. */
function reportedTable(groups: readonly (UsageGroup | UsageByModel)[], what: string): Html {
  const said = groups
    .map((group) => ({ key: "key" in group ? group.key : group.model, reported: "reported" in group ? group.reported : group }))
    .filter((group) => group.reported.attempts > 0);
  if (said.length === 0) return html`<p class="small muted">No ${what} reported a usage.</p>`;
  return html`<table>
    <thead><tr><th>${what}</th><th>Attempts reporting</th><th>Input tokens</th><th>Of which cached</th><th>Output tokens</th><th>Cost (USD)</th></tr></thead>
    <tbody>${said.map((group) => html`<tr><td>${group.key}</td><td>${group.reported.attempts}</td><td>${group.reported.inputTokens}</td><td>${group.reported.cachedTokens ?? none}</td><td>${group.reported.outputTokens}</td><td>${group.reported.costUsd ?? none}</td></tr>`)}</tbody>
  </table>`;
}

/** What was reported in all, on a line of its own: apart from the characters and the time, which are measured. */
function reportedInAll(sum: ReportedSum): Html {
  if (sum.attempts === 0) return html`<p class="small muted">No attempt reported a usage.</p>`;
  const of = (name: string, value: number | null): string => (value === null ? "" : `; ${name} ${value}`);
  const cost = sum.costUsd === null ? "" : `; cost $${sum.costUsd}`;
  return html`<p class="small">${sum.attempts} attempt(s) reported a usage: ${sum.inputTokens} input tokens${of("of which cached", sum.cachedTokens)}; ${sum.outputTokens} output tokens${of(
    "reasoning",
    sum.reasoningTokens,
  )}${cost}. A number a worker gave, and not one the kernel measured.</p>`;
}

function body(context: CardContext): Html {
  const sum = summary(context.slices[SLICE]);
  return html`<p>The last ${DAYS} days${sum === undefined ? NOTHING : html`: ${sum.attempts} attempt(s), ${outcomes(sum)}`}.</p>
    <h3>Measured: in all</h3>
    ${
      sum === undefined
        ? html`<p class="small muted">The slice "${SLICE}" is not registered, so nothing is summed here.</p>`
        : html`<p class="small">${sum.promptChars} prompt characters read, once for each attempt. ${lasted(sum.wallMs) || "0 ms"} of work with a worker.</p>`
    }
    <h3>Measured: by role</h3>
    ${table(sum?.byRole ?? [], "role")}
    <h3>Measured: by worker</h3>
    ${table(sum?.byWorker ?? [], "worker")}
    <h3>Reported by the workers: in all</h3>
    ${sum === undefined ? html`<p class="small muted">The slice "${SLICE}" is not registered, so nothing is summed here.</p>` : reportedInAll(reports(sum))}
    <h3>Reported: by role</h3>
    ${reportedTable(sum?.byRole ?? [], "role")}
    <h3>Reported: by worker</h3>
    ${reportedTable(sum?.byWorker ?? [], "worker")}
    <h3>Reported: by model</h3>
    ${sum === undefined ? NOTHING : reportedTable(models(sum), "model")}`;
}

const card: MainCard = { slot: "main", id: "usage", title: "Usage", order: 70, render: (context) => page(body(context)) };

/** The slice `usage` of the module `usage`: a `UsageSummary` of the last seven days. */
const slice: StateSlice = { id: SLICE, read: ({ ctx }) => usageSummary(ctx, { days: DAYS }) };

export const usage: Module = { id: "usage", title: "Usage", cards: [card], slices: [slice] };
