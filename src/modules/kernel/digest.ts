// The kernel module `digest` (§6.15): the company at a glance, for a person. It draws what the command
// `digest` prints for a director (§7.11), from the one function, so that the two cannot disagree. The
// slice adds the digest of the last twenty-four hours to the state document, where the card reads it.
// The card writes nothing: what it shows is opened in its drawer, and answered there.

import { digestOf } from "../../cli/index.ts";
import type { Digest, DigestFailure, DigestMeasured, DigestReported, DigestRunFailure } from "../../cli/index.ts";
import type { CardContext, Html, MainCard, StateSlice } from "../../http/index.ts";
import { html } from "../html.ts";
import type { Module } from "../types.ts";
import { joined, lasted, moment, NOTHING, opener, page, pill } from "./parts.ts";

/** The id of the slice, which is the key it adds to the state document (§6.19). */
const SLICE = "digest";

/** The statuses of a run, in the order the digest says them. */
const RUN_STATUSES = ["queued", "running", "waiting", "done", "failed", "rejected", "cancelled"] as const;

/** An object that is not a list, as the parts of a slice are. */
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a field is to the card: a text, a number, an object of numbers, or a value that was given or null — never undefined, which would be drawn as a word. */
type Kind = "text" | "number" | "counts" | "given";
const KIND: Record<Kind, (value: unknown) => boolean> = {
  text: (value) => typeof value === "string",
  number: (value) => typeof value === "number",
  counts: (value) => object(value) && Object.values(value).every((n) => typeof n === "number"),
  given: (value) => value === null || typeof value === "number" || typeof value === "string",
};

/** Whether an object holds each named field, of its kind. */
function holds(value: unknown, fields: Readonly<Record<string, Kind>>): boolean {
  return object(value) && Object.entries(fields).every(([field, kind]) => KIND[kind](value[field]));
}

/** A list of objects that each hold their fields. */
function listed(value: unknown, fields: Readonly<Record<string, Kind>>): boolean {
  return Array.isArray(value) && value.every((item) => holds(item, fields));
}

/**
 * Whether what a card was given under the key of the slice is a digest: a card is given slices it
 * did not make. Every field the card reads is looked at, as deep as the card goes, so that one of
 * another shape is refused here, and not by a fault or by a word while drawing.
 */
function given(value: unknown): Digest | undefined {
  if (!object(value)) return undefined;
  // A part that is no object is an empty one: a field of it is then found wanting.
  const part = (one: unknown): Record<string, unknown> => (object(one) ? one : {});
  const jobs = part(value.jobs);
  const forYou = part(value.forYou);
  const failed = part(value.failed);
  const usage = part(value.usage);
  const measured = part(usage.measured);
  const reported = part(usage.reported);
  const whole =
    holds(value, { at: "text", since: "text", hours: "number", timersInAll: "number" }) &&
    KIND.counts(value.runs) &&
    KIND.counts(usage.byOutcome) &&
    holds(jobs, { queued: "counts", leased: "counts", parked: "counts" }) &&
    holds(forYou, { todosInAll: "number", runsInAll: "number" }) &&
    listed(forYou.todos, { id: "text", title: "text", since: "text" }) &&
    listed(forYou.runs, { id: "text", pipeline: "text", since: "text" }) &&
    holds(failed, { jobsInAll: "number", runsInAll: "number" }) &&
    listed(failed.jobs, { id: "text", title: "text", role: "given", attempts: "number", at: "text", error: "text" }) &&
    listed(failed.runs, { id: "text", pipeline: "text", status: "text", at: "text", error: "text" }) &&
    listed(value.timers, { id: "text", title: "text", dueAt: "text" }) &&
    holds(measured, { attempts: "number", promptChars: "number", wallMs: "number" }) &&
    listed(measured.byRole, { role: "text", attempts: "number", promptChars: "number", wallMs: "number" }) &&
    holds(reported, { attempts: "number", inputTokens: "number", outputTokens: "number", cachedTokens: "given", reasoningTokens: "given", costUsd: "given" }) &&
    listed(reported.byRole, { role: "text", attempts: "number", inputTokens: "number", outputTokens: "number", cachedTokens: "given", costUsd: "given" });
  return whole ? (value as unknown as Digest) : undefined;
}

/** The roles of the three counts of jobs, each once: those with the most waiting first, then by name. */
function rolesOf(jobs: Digest["jobs"]): string[] {
  const most = new Map<string, number>();
  for (const count of Object.values(jobs)) {
    for (const [role, n] of Object.entries(count)) most.set(role, (most.get(role) ?? 0) + n);
  }
  return [...most].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([role]) => role);
}

function jobsTable(jobs: Digest["jobs"]): Html {
  const roles = rolesOf(jobs);
  if (roles.length === 0) return html`<p class="small muted">No job waits: none is queued, with a worker or parked.</p>`;
  return html`<table>
    <thead><tr><th>Role</th><th>Queued</th><th>With a worker</th><th>Parked</th></tr></thead>
    <tbody>${roles.map((role) => html`<tr><td>${role}</td><td>${jobs.queued[role] ?? 0}</td><td>${jobs.leased[role] ?? 0}</td><td>${jobs.parked[role] ?? 0}</td></tr>`)}</tbody>
  </table>`;
}

/** How many there are in all, said in the head of a list where it holds its most and no more. */
const inAll = (list: readonly unknown[], all: number): string => (all > list.length ? ` (${all} in all)` : "");

/** What a list that holds its most says of the rest, and where the rest are read. */
const more = (list: readonly unknown[], all: number, where: string): Html => (all > list.length ? html`<p class="small muted">and ${all - list.length} more, ${where}</p>` : NOTHING);

function forYou(digest: Digest): Html {
  const { todos, runs, todosInAll, runsInAll } = digest.forYou;
  if (todosInAll === 0 && runsInAll === 0) return html`<p class="small muted">Nothing waits for you.</p>`;
  return html`${todosInAll === 0
    ? NOTHING
    : html`<p class="small">To-dos, the oldest first${inAll(todos, todosInAll)}:</p>
        <ul class="list">${todos.map((todo) => html`<li>${opener("job", todo.id, todo.id) ?? NOTHING} ${todo.title} <span class="small muted">since ${moment(todo.since)}</span></li>`)}</ul>${more(
          todos,
          todosInAll,
          "on the board",
        )}`}
    ${runsInAll === 0
      ? NOTHING
      : html`<p class="small">Runs at a gate, the one that has waited the longest first${inAll(runs, runsInAll)}:</p>
        <ul class="list">${runs.map((run) => html`<li>${opener("run", run.id, run.id) ?? NOTHING} ${run.pipeline} <span class="small muted">since ${moment(run.since)}</span></li>`)}</ul>${more(
          runs,
          runsInAll,
          "on the Runs card",
        )}`}`;
}

/** What a failure says: the way to its drawer, what it is, when it ended, and its last error. */
function failure(kind: "job" | "run", one: DigestFailure | DigestRunFailure): Html {
  const job = one as DigestFailure;
  const run = one as DigestRunFailure;
  const what = kind === "job" ? `${job.title}${job.role === null ? "" : ` (${job.role})`}, ${job.attempts} attempt(s)` : `${run.pipeline}, ${run.status}`;
  return html`<li>${opener(kind, one.id, one.id) ?? NOTHING} ${what} <span class="small muted">${moment(one.at)}</span>${one.error === "" ? NOTHING : html`<br /><span class="small bad">${one.error}</span>`}</li>`;
}

function failed(digest: Digest): Html {
  const { jobs, runs, jobsInAll, runsInAll } = digest.failed;
  if (jobsInAll === 0 && runsInAll === 0) return html`<p class="small muted">Nothing failed in the last ${digest.hours} hours.</p>`;
  const rest = (list: readonly unknown[], all: number): Html => (all > list.length ? html`<p class="small muted">and ${all - list.length} more</p>` : NOTHING);
  return html`${jobsInAll === 0 ? NOTHING : html`<p class="small">Jobs that failed, the newest first (${jobsInAll}):</p><ul class="list">${jobs.map((one) => failure("job", one))}</ul>${rest(jobs, jobsInAll)}`}
    ${runsInAll === 0 ? NOTHING : html`<p class="small">Runs that failed or that you rejected, the newest first (${runsInAll}):</p><ul class="list">${runs.map((one) => failure("run", one))}</ul>${rest(runs, runsInAll)}`}`;
}

function runsLine(runs: Digest["runs"]): Html {
  return html`<p>${joined(
    RUN_STATUSES.map((status) => html`${pill(status)} ${runs[status] ?? 0}`),
    " · ",
  )}</p>`;
}

function timers(digest: Digest): Html {
  const { timers, timersInAll } = digest;
  if (timersInAll === 0) return html`<p class="small muted">No timer is due.</p>`;
  return html`<ul class="list">${timers.map((timer) => html`<li>${opener("timer", timer.id, timer.id) ?? NOTHING} ${timer.title} <span class="small muted">was due at ${moment(timer.dueAt)}</span></li>`)}</ul>${more(
    timers,
    timersInAll,
    "on the Timers card",
  )}
    <p class="small muted">A server that runs fires them at its next look.</p>`;
}

function measuredTable(groups: readonly DigestMeasured[]): Html {
  if (groups.length === 0) return html`<p class="small muted">No role made an attempt that ended.</p>`;
  return html`<table>
    <thead><tr><th>Role</th><th>Attempts</th><th>Prompt characters</th><th>Wall time</th></tr></thead>
    <tbody>${groups.map((group) => html`<tr><td>${group.role}</td><td>${group.attempts}</td><td>${group.promptChars}</td><td>${lasted(group.wallMs) || "0 ms"}</td></tr>`)}</tbody>
  </table>`;
}

/** A count that nobody reported: a dash, and never a zero, which would say that a worker gave one. */
const none: Html = html`<span class="muted">—</span>`;

function reportedTable(groups: readonly DigestReported[]): Html {
  const said = groups.filter((group) => group.attempts > 0);
  if (said.length === 0) return html`<p class="small muted">No role reported a usage.</p>`;
  return html`<table>
    <thead><tr><th>Role</th><th>Attempts reporting</th><th>Input tokens</th><th>Of which cached</th><th>Output tokens</th><th>Cost (USD)</th></tr></thead>
    <tbody>${said.map((group) => html`<tr><td>${group.role}</td><td>${group.attempts}</td><td>${group.inputTokens}</td><td>${group.cachedTokens ?? none}</td><td>${group.outputTokens}</td><td>${group.costUsd ?? none}</td></tr>`)}</tbody>
  </table>`;
}

function usagePart(digest: Digest): Html {
  const { measured, reported, byOutcome } = digest.usage;
  const of = (name: string, value: number | null): string => (value === null ? "" : `; ${name} ${value}`);
  return html`<p class="small"><strong>Measured.</strong> ${measured.attempts} attempt(s): ${Object.entries(byOutcome)
    .map(([outcome, count]) => `${outcome} ${count}`)
    .join(", ")}. ${measured.promptChars} prompt characters read, once for each attempt; ${lasted(measured.wallMs) || "0 ms"} of work with a worker.</p>
    ${measuredTable(measured.byRole)}
    ${
      reported.attempts === 0
        ? html`<p class="small"><strong>Reported by the workers.</strong> No attempt reported a usage.</p>`
        : html`<p class="small"><strong>Reported by the workers.</strong> ${reported.attempts} attempt(s) reported a usage: ${reported.inputTokens} input tokens${of(
            "of which cached",
            reported.cachedTokens,
          )}; ${reported.outputTokens} output tokens${of("reasoning", reported.reasoningTokens)}${reported.costUsd === null ? "" : `; cost $${reported.costUsd}`}. A number a worker gave, and not one the kernel measured.</p>`
    }
    ${reportedTable(reported.byRole)}`;
}

function body(context: CardContext): Html {
  const digest = given(context.slices[SLICE]);
  if (digest === undefined) return html`<p class="small muted">The slice "${SLICE}" is not registered, so nothing is said here.</p>`;
  return html`<p>The last ${digest.hours} hours, at ${moment(digest.at)}.</p>
    <h3>Jobs that wait</h3>
    ${jobsTable(digest.jobs)}
    <h3>For you</h3>
    ${forYou(digest)}
    <h3>What failed</h3>
    ${failed(digest)}
    <h3>Runs</h3>
    ${runsLine(digest.runs)}
    <h3>Timers that are due</h3>
    ${timers(digest)}
    <h3>Usage</h3>
    ${usagePart(digest)}`;
}

const card: MainCard = { slot: "main", id: "digest", title: "Digest", order: 15, render: (context) => page(body(context)) };

/** The slice `digest` of the module `digest`: a `Digest` of the last twenty-four hours. */
// A day, the function's own unless said: the one thing the card takes from cli is the function (§7.12).
const slice: StateSlice = { id: SLICE, read: ({ ctx }) => digestOf(ctx) };

export const digest: Module = { id: "digest", title: "Digest", cards: [card], slices: [slice] };
