// What more than one card draws in the same way: a job on the board and a tick in the queue, the
// controls of a timer on its own card and on the schedule of a role, and what is said and done of
// a run on its card and in its drawer. Written once here, the acts of the operator on a job, a
// timer or a run are the same wherever the operator meets it, and each is offered only where the
// ledger would take it (§6.2.9, §6.2.10, §6.3.8).

import type { EventRow } from "../../core/index.ts";
import type { Html } from "../../http/index.ts";
import type { JobView } from "../../jobs/index.ts";
import type { Run } from "../../pipeline/index.ts";
import { describeSpec } from "../../timers/index.ts";
import type { TimerRow, TimerSpec } from "../../timers/index.ts";
import { html } from "../html.ts";
import { at, button, buttons, eventItem, moment, NOTHING, opener, PAGE, pill } from "./parts.ts";

/** Where each of the operator's acts on a job is theirs: a cancel (J10, J11), a retry (J9), a park (J8). A to-do is never parked, and a tick is never retried by itself. */
const CANCELABLE: readonly string[] = ["queued", "parked", "leased", "failed", "open"];
const RETRYABLE: readonly string[] = ["queued", "parked", "failed"];
const PARKABLE: readonly string[] = ["queued", "failed"];

/** Which of the operator's acts a card offers. The queue offers neither a park nor a retry: a tick is its run's to hold. */
export interface May {
  park: boolean;
  retry: boolean;
}
const EVERY_ACT: May = { park: true, retry: true };
export const NO_HOLD: May = { park: false, retry: false };

/** Where a job stands and since when, in the words of §6.2. */
function standing(job: JobView, now: string): string {
  // A to-do has no attempt: it is never leased.
  const attempt = job.kind === "todo" ? "" : ` (attempt ${job.attempts} of ${job.maxAttempts})`;
  switch (job.status) {
    case "queued":
      return job.availableAt !== null && job.availableAt > now ? `next attempt at ${moment(job.availableAt)}${attempt}` : "ready";
    case "parked":
      return "parked: nothing takes it until you retry it";
    case "leased":
      return `with ${job.leasedBy ?? "nobody"} until ${moment(job.leaseUntil)}${attempt}`;
    case "open":
      return `open since ${moment(job.createdAt)}`;
    case "failed":
      return `failed at ${moment(job.doneAt)}${attempt}`;
    case "done":
      return `done at ${moment(job.doneAt)}`;
    default:
      return `${job.status} at ${moment(job.doneAt)}`;
  }
}

/** What is said of a job under its title: its id, its kind, its role, where it stands, and who queued it. */
export function jobMeta(job: JobView, now: string): string {
  const said: string[] = [job.id, job.kind];
  if (job.role !== null) said.push(`role ${job.role}`);
  if (job.kind === "tick") said.push(`run ${job.runId ?? "?"}, stage ${job.stage ?? "?"}`);
  said.push(standing(job, now), `from ${job.origin}`);
  return said.join(" · ");
}

/** The acts of the operator on a job, each drawn only where the ledger takes it. */
export function jobActions(job: JobView, now: string, may: May = EVERY_ACT): Html {
  const open = opener("job", job.id);
  const base = at("api", "jobs", job.id);
  if (base === undefined) return buttons([open], "This job cannot be reached from the page: its id has a character no address carries.");
  const ready = job.status === "queued" && job.availableAt !== null && job.availableAt <= now;
  return buttons([
    // Take: the page leases as its own worker, and the prompt comes with the lease (§6.13, D75).
    ready ? button("Take", { path: `${base}/lease`, body: { as: PAGE }, copy: "job.prompt", toast: "The job is with the page: its prompt is copied" }, "primary", "small") : undefined,
    CANCELABLE.includes(job.status) && !job.cancelRequested
      ? button(
          "Cancel",
          {
            path: `${base}/cancel`,
            confirm:
              job.status === "leased"
                ? `Ask to cancel ${job.id}? The worker that holds it is not stopped: the job ends when it reports or when its lease runs out.`
                : `Cancel ${job.id}?`,
          },
          "danger",
          "small",
        )
      : undefined,
    may.retry && job.kind === "task" && RETRYABLE.includes(job.status)
      ? button("Retry", { path: `${base}/retry`, toast: "A fresh cycle: the job is ready now" }, "small")
      : undefined,
    may.park && job.kind === "task" && PARKABLE.includes(job.status) ? button("Park", { path: `${base}/park`, toast: "Parked until you retry it" }, "small") : undefined,
    job.kind === "todo" && job.status === "open" ? button("Done", { path: `${base}/done`, toast: "The to-do is done" }, "primary", "small") : undefined,
    // A tick is its run's: the run is one click away.
    job.runId === null ? undefined : opener("run", job.runId, "run"),
    open,
  ]);
}

/** A job as a column of the board and the list of the ticks show it. */
export function jobItem(job: JobView, now: string, may: May = EVERY_ACT): Html {
  return html`<li class="job ${job.status}">
    <div class="title">${job.title}</div>
    <div class="small muted">${jobMeta(job, now)}</div>
    ${job.cancelRequested ? html`<div class="small bad">Cancel asked: the job ends when ${job.leasedBy ?? "the worker"} reports, or when its lease runs out.</div>` : NOTHING}
    ${job.error === null ? NOTHING : html`<div class="small bad">${job.error}</div>`}
    ${job.note === null ? NOTHING : html`<div class="small">Note: ${job.note}</div>`}
    ${jobActions(job, now, may)}
  </li>`;
}

/** What is said of a timer: its spec in words, whether it is on, when it runs next, and what went wrong the last time it ran. */
export function timerFacts(row: TimerRow): Html {
  return html`<div class="small">${pill(row.enabled ? "running" : "queued", row.enabled ? "on" : "off")} ${describeSpec(row.spec)}${
    row.nextRunAt === null ? NOTHING : html` · next at ${moment(row.nextRunAt)}`
  }${row.lastFiredAt === null ? NOTHING : html` · last fired ${moment(row.lastFiredAt)}`}${
    row.lastError === null ? NOTHING : html`<br /><span class="bad">${row.lastError}</span>`
  }</div>`;
}

/** What an interval takes (§6.4.1): a quarter of an hour to thirty days. The timers keep these two and do not give them out; the form only hints them to the browser, and the server is the one that refuses. */
const INTERVAL = { least: 15, most: 30 * 24 * 60 };

/** The four forms that set a spec (§6.4.1, §6.4.6): one a kind. The page sends every field of a form that is not empty, and a field the kind does not use is refused, so the fields of one kind cannot share a form with those of another. */
function specForms(base: string, spec: TimerSpec): Html {
  const set = html`<button type="submit" class="small">Set</button>`;
  const time = (value: string): Html => html`<label>At <input type="text" name="time" value="${value}" placeholder="09:00" required /></label>`;
  return html`<form data-post="${base}" class="row">
      <span class="small muted">Every</span>
      <input type="hidden" name="kind" value="interval" />
      <label>Minutes <input type="number" name="everyMinutes" value="${spec.kind === "interval" ? spec.everyMinutes : 60}" min="${INTERVAL.least}" max="${INTERVAL.most}" step="1" required /></label>
      ${set}
    </form>
    <form data-post="${base}" class="row">
      <span class="small muted">Daily</span>
      <input type="hidden" name="kind" value="daily" />
      ${time(spec.kind === "daily" || spec.kind === "weekly" ? spec.time : "09:00")}
      ${set}
    </form>
    <form data-post="${base}" class="row">
      <span class="small muted">Weekly on</span>
      <input type="hidden" name="kind" value="weekly" />
      <label>Weekday (0 is Sunday) <input type="number" name="weekday" value="${spec.kind === "weekly" ? spec.weekday : 1}" min="0" max="6" step="1" required /></label>
      ${time(spec.kind === "daily" || spec.kind === "weekly" ? spec.time : "09:00")}
      ${set}
    </form>
    <form data-post="${base}" class="row">
      <span class="small muted">Once, an ISO 8601 moment</span>
      <input type="hidden" name="kind" value="one-shot" />
      <label>At <input type="text" name="at" value="${spec.kind === "one-shot" ? spec.at : ""}" placeholder="2026-05-01T09:00:00" required /></label>
      ${set}
    </form>`;
}

/** The controls of a timer: on, off and the forms of its spec; Fire now where its own action is run by hand (§6.4.6). */
export function timerControls(id: string, row: TimerRow, fire: boolean): Html {
  const base = at("api", "timers", id);
  if (base === undefined) return html`<p class="small bad">This timer cannot be reached from the page: its id has a character no address carries.</p>`;
  return html`<div class="buttons">
      ${button("On", { path: base, body: { enabled: true } })}
      ${button("Off", { path: base, body: { enabled: false } })}
      ${fire ? button("Fire now", { path: `${base}/fire`, confirm: `Run ${id} now? Its action runs as it does when the timer is due, and the schedule does not move.` }) : NOTHING}
    </div>
    ${specForms(base, row.spec)}`;
}

/** The events of one item as a list, oldest first; a sentence when the log holds none. */
export function happened(events: readonly EventRow[]): Html {
  return events.length === 0 ? html`<p class="small muted">Nothing is in the log.</p>` : html`<ol class="list">${events.map(eventItem)}</ol>`;
}

/** What is said of a run: its id, its pipeline, who queued it, and when. */
export function runMeta(run: Run): string {
  const said: string[] = [run.id, run.pipeline, `from ${run.origin}`, `queued ${moment(run.createdAt)}`];
  if (run.startedAt !== null) said.push(`started ${moment(run.startedAt)}`);
  if (run.endedAt !== null) said.push(`ended ${moment(run.endedAt)}`);
  if (run.status === "running" && run.owner !== null) said.push(`followed by pid ${run.owner}`);
  return said.join(" · ");
}

/** The acts of the operator on a run (§6.3.8 to §6.3.10), each where the run's status is its. */
export function runActions(run: Run): Html {
  const base = at("api", "runs", run.id);
  const open = opener("run", run.id);
  if (base === undefined) return buttons([open], "This run cannot be reached from the page: its id has a character no address carries.");
  const going = run.status === "queued" || run.status === "running" || run.status === "waiting";
  return html`${buttons([
      run.status === "waiting" ? button("Continue", { path: `${base}/continue`, toast: "The run goes on" }, "primary") : undefined,
      going ? button("Cancel", { path: `${base}/cancel`, confirm: `Cancel ${run.id}? Its ticks in the queue are cancelled, and a worker that holds one is asked to stop.` }, "danger") : undefined,
      run.status === "failed" ? button("Retry", { path: `${base}/retry`, toast: "The run is queued again" }, "primary") : undefined,
      open,
    ])}${
      run.status === "waiting"
        ? html`<form data-post="${base}/reject" data-confirm="Reject ${run.id}? The stages after the gate are skipped, and the run is ended.">
            <div class="row"><label>Why you reject it (you may leave this empty) <input type="text" name="note" /></label><button type="submit" class="danger">Reject</button></div>
          </form>`
        : NOTHING
    }`;
}
