// The kernel module `health` (§6.15): one card, the first of the page. It shows what health found
// (§6.20) with the fix of every finding, and under it what runs: the transport, the workers and
// the queue. It is where the operator stops the server, after the page has said yes.

import type { CardContext, Html, MainCard } from "../../http/index.ts";
import type { Health } from "../../health/index.ts";
import type { Finding } from "../../health/index.ts";
import { html } from "../html.ts";
import { button, joined, moment, NOTHING, opener, page, pill } from "./parts.ts";
import type { Module } from "../types.ts";

/** "never" for a visit nobody made. */
const when = (at: string | null): string => (at === null ? "never" : moment(at));

/** Every finding with its code and its fix. The findings are health's, ordered as §6.20 says: the page adds nothing and sorts nothing. */
function findings(list: readonly Finding[]): Html {
  if (list.length === 0) return html`<p>Nothing is wrong.</p>`;
  return html`<ul class="list">${list.map(
    (finding) =>
      html`<li>${pill(finding.severity)} <span class="mono small">${finding.code}</span><br />${finding.message}<br /><span class="small muted">Fix: ${finding.fix}</span></li>`,
  )}</ul>`;
}

/** The transport in force, as the server sees it: what runs under it, how the last child ended, and its last error. */
function transport(state: Readonly<CardContext["state"]>): Html {
  const { transport: inForce } = state;
  const exit = inForce.lastExit;
  return html`<p class="small">${inForce.id}${
    inForce.running.length === 0
      ? NOTHING
      : html`: ${joined(
          inForce.running.map((one) => html`${opener("job", one.jobId, one.jobId)} since ${moment(one.startedAt)}`),
          ", ",
        )}`
  }<br />${exit === null ? "It started no job yet." : html`Last exit: ${exit.jobId} with code ${exit.code ?? "none"} at ${moment(exit.at)}`}${
    inForce.lastError === null ? NOTHING : html`<br /><span class="bad">${inForce.lastError}</span>`
  }</p>${exit !== null && exit.tail !== "" ? html`<pre>${exit.tail}</pre>` : NOTHING}`;
}

/** The workers the ledger knows: when each came last, the sitting each is in, and the jobs each holds. */
function workers(state: Readonly<CardContext["state"]>): Html {
  if (state.workers.length === 0) return html`<p class="small">No worker is known yet: one is known when it takes a job.</p>`;
  return html`<p class="small">${state.health.workers.known} known; the last visit ${when(state.health.workers.lastVisitAt)}.</p>
    <table>
      <thead><tr><th>Worker</th><th>Last visit</th><th>Sitting</th><th>Holds</th></tr></thead>
      <tbody>${state.workers.map(
        (worker) =>
          html`<tr><td>${worker.name}</td><td>${when(worker.lastVisitAt)}</td><td>${
            worker.sitting === null ? "none" : `${worker.sitting.jobsTaken} since ${moment(worker.sitting.startedAt)}`
          }</td><td>${worker.holding.map((id) => opener("job", id, id))}</td></tr>`,
      )}</tbody>
    </table>`;
}

/** The queue as health counts it, and the job that has waited longest. */
function queue(health: Health): Html {
  const oldest = health.queue.oldestReady;
  return html`<p class="small">${health.queue.ready} ready, ${health.queue.leased} with a worker, ${health.queue.parked} parked.${
    oldest === null ? NOTHING : html` The oldest ready job has waited ${oldest.waitedMinutes} min: ${oldest.title} ${opener("job", oldest.id, oldest.id)}.`
  }</p>`;
}

function body(context: CardContext): Html {
  const { health } = context.state;
  return html`<p>${pill(health.status)}</p>
    ${findings(health.findings)}
    <h3>The transport</h3>
    ${transport(context.state)}
    <h3>The workers</h3>
    ${workers(context.state)}
    <h3>The queue</h3>
    ${queue(health)}
    <h3>The runs and the timers</h3>
    <p class="small">Runs: ${health.runs.queued} queued, ${health.runs.running} running, ${health.runs.waiting} waiting. Timers: ${health.timers.due} due, ${health.timers.errored} with an error.</p>
    <div class="buttons">${button("Stop server", { path: "/api/stop", confirm: "Stop the server? The runs that go on are taken up where they stand at the next start." }, "danger")}</div>`;
}

const card: MainCard = {
  slot: "main",
  id: "health",
  title: "Health",
  order: 10,
  render: (context) => page(body(context)),
};

export const health: Module = { id: "health", title: "Health", cards: [card] };
