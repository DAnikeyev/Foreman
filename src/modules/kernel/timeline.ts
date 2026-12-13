// The timeline of a job and of a run, for their drawers (§6.15): what the log says and what the rows of
// the attempts and of the stages say, in one list, oldest first. The log says what became of the job at
// each moment; the row of an attempt says how long it ran and what its report was refused by; the row of
// a stage says how many attempts it took and how long it waited. So what went wrong is read in one place.
//
// Nothing is summed and nothing is judged here: each line is one moment's fact. Where two share a
// moment, the end of an attempt comes before the lines of the log, for the attempt ends before the log
// says what became of the job; and the end of a stage comes after them, for a stage ends once the log
// has said what became of its job.

import type { Ctx, EventRow } from "../../core/index.ts";
import type { Html } from "../../http/index.ts";
import { attemptsOf, MOST_REFUSALS } from "../../jobs/index.ts";
import type { AttemptRow, Job } from "../../jobs/index.ts";
import type { StageView } from "../../pipeline/index.ts";
import { html } from "../html.ts";
import { eventLine, eventsOf, lasted, moment, NOTHING } from "./parts.ts";

/** One moment of a timeline. */
interface Part {
  at: string;
  /** Whether it comes before the lines of the log that share its moment. */
  first: boolean;
  /** The order of a line among those the log gives. */
  order: number;
  line: Html;
}

/** By moment, oldest first; where two share one, what is marked first, then the rest in the order they were made, and the log in its own. */
function oldestFirst(one: Part, other: Part): number {
  return one.at < other.at ? -1 : one.at > other.at ? 1 : Number(other.first) - Number(one.first) || one.order - other.order;
}

/** The most lines of the log a timeline holds: the newest. An item that has more says so where the first of them stands. */
const MOST_LINES = 1000;

const time = (at: string): Html => html`<span class="nowrap mono small">${moment(at)}</span>`;

/** The lines of the log, each as the Events card shows it; the first of them says when more went before it than a timeline holds. */
function logLines(ctx: Ctx, column: "jobId" | "runId", id: string): Part[] {
  // One line more than a timeline holds is asked for, to know whether any went before: a log of exactly the most has none before it.
  const events = eventsOf(ctx, column, id, MOST_LINES + 1);
  const cut = events.length > MOST_LINES;
  return (cut ? events.slice(1) : events).map((event, order) => ({
    at: event.at,
    first: false,
    order,
    line: html`<li>${eventLine(event)}${order === 0 && cut ? html` <span class="small muted">(the newest ${MOST_LINES} lines of the log are shown)</span>` : NOTHING}</li>`,
  }));
}

/** How long an attempt or a stage has gone on: from its start to now, and nothing where that is no time. */
function soFar(startedAt: string, now: string): Html {
  const ms = Date.parse(now) - Date.parse(startedAt);
  return Number.isFinite(ms) && ms >= 0 ? html`, ${lasted(ms)} so far` : NOTHING;
}

/** What the row of an attempt says of the refusals its report met, each at its moment. */
function refusedLines(attempt: AttemptRow, ended: boolean): Part[] {
  const gone = attempt.refusals.all - attempt.refusals.last.length;
  return attempt.refusals.last.map((refusal, order) => {
    // A refusal comes after the lines of the log of its moment, for it met a report made once the job was leased — unless it
    // is of the moment its attempt ended: then it comes first, before the end and the log, for the worker reported again at once.
    const last = ended && refusal.at === attempt.endedAt;
    return {
      at: refusal.at,
      first: last,
      order: last ? order : Number.MAX_SAFE_INTEGER,
      line: html`<li>${time(refusal.at)} <span class="small bad">report refused: ${refusal.message}</span>${order === 0 && gone > 0 ? html` <span class="small muted">(${gone} before it are not kept)</span>` : NOTHING}</li>`,
    };
  });
}

/** What the row of one attempt adds to the log: how long it ran, and — while it runs — how long it has run so far. */
function attemptLines(attempt: AttemptRow, now: string): Part[] {
  const who = html`attempt ${attempt.attempt} with ${attempt.worker}`;
  // An attempt that runs is a fact of now: its line stands where the timeline ends.
  if (attempt.endedAt === null) {
    return [...refusedLines(attempt, false), { at: now, first: false, order: Number.MAX_SAFE_INTEGER, line: html`<li>${time(now)} ${who}: running${soFar(attempt.startedAt, now)}</li>` }];
  }
  const how = attempt.outcome === "done" ? "accepted" : attempt.outcome;
  // The end comes before the log of its moment, and after every refusal of that moment.
  const end: Part = { at: attempt.endedAt, first: true, order: MOST_REFUSALS, line: html`<li>${time(attempt.endedAt)} ${who}: ${how}${attempt.wallMs === null ? NOTHING : html`, ${lasted(attempt.wallMs)}`}</li>` };
  return [...refusedLines(attempt, true), end];
}

/** The timeline of a job: its lines of the log, and what the rows of its attempts add (§6.11). */
export function jobTimeline(ctx: Ctx, job: Job, now: string): Html {
  const parts = [...logLines(ctx, "jobId", job.id), ...attemptsOf(ctx.ledger, job.id).flatMap((attempt) => attemptLines(attempt, now))];
  return list(parts);
}

/** What the row of a stage adds to the log: how many attempts it took, and how long a job stage waited; a stage that goes on is a fact of now. */
function stageLines(stage: StageView, now: string): Part[] {
  if (stage.startedAt === null) return [];
  const attempts = `${stage.attempts} attempt(s)`;
  if (stage.endedAt === null) return [{ at: now, first: false, order: Number.MAX_SAFE_INTEGER, line: html`<li>${time(now)} stage ${stage.name}: ${stage.status}, ${attempts}${soFar(stage.startedAt, now)}</li>` }];
  // A job stage waits for a tick, and waiting is not work (§6.3.6).
  const time_ = stage.kind === "job" ? html`, waited ${lasted(stage.waitedMs) || "0 ms"}` : NOTHING;
  // The end of a stage comes after the log of its moment: a stage ends once the log has said what became of its job.
  return [{ at: stage.endedAt, first: false, order: Number.MAX_SAFE_INTEGER, line: html`<li>${time(stage.endedAt)} stage ${stage.name}: ${stage.status}, ${attempts}${time_}</li>` }];
}

/** The timeline of a run: its lines of the log, and what the rows of its stages add (§6.3.4). */
export function runTimeline(ctx: Ctx, run: { id: string; stages: readonly StageView[] }, now: string): Html {
  const parts = [...logLines(ctx, "runId", run.id), ...run.stages.flatMap((stage) => stageLines(stage, now))];
  return list(parts);
}

function list(parts: readonly Part[]): Html {
  if (parts.length === 0) return html`<p class="small muted">Nothing is in the log yet.</p>`;
  return html`<ol class="list">${[...parts].sort(oldestFirst).map((one) => one.line)}</ol>`;
}
