// The transitions of §6.2.3 that more than one part of the queue makes, so that they are made one way:
// a lease (J3), the end of an attempt that went wrong (J5, J6, J7), a cancellation, asked for or at
// once (J10, J11, J13), and the cascade that takes the children of a cancelled job. With them the line
// each writes in the log (§6.24).
//
// Each runs in the transaction of the part that called it: the event and the change stand or fall together.
import { addEvent, iso, query } from "../core/index.ts";
import type { Ledger } from "../core/index.ts";
import { backoffMinutes } from "./registry.ts";
import {
  attemptTime, changeJob, cut, endAttempt, JOB_COLUMNS, jobById, keepLastKind, leasesRunOut, momentOf, REASON_CHARS, startAttempt, toJob,
} from "./rows.ts";
import type { Core, Moment } from "./rows.ts";
import type { Job, JobStatus } from "./types.ts";

/** The statuses a job is cancelled from at once, and that a cascade takes with it (§6.2.9). */
export const OPEN: readonly JobStatus[] = ["queued", "parked", "failed", "open"];

/** One line of the log for a job (§6.24), in the caller's transaction. `ofRole` says whether its data names the role. */
export function jobEvent(core: Core, job: Job, at: string, kind: string, message: string, ofRole: boolean): void {
  const data = ofRole ? { job: job.id, role: job.role } : { job: job.id };
  core.wrote(addEvent(core.ctx.ledger, { at, kind, message, jobId: job.id, runId: job.runId, data }));
}

/** `job.done` (§6.24), with the to-dos the report opened. In the caller's transaction. */
export function doneEvent(core: Core, job: Job, at: string, todos: string[]): void {
  const what = job.role === null ? job.title : `${job.role} — ${job.title}`;
  const asked = todos.length > 0 ? `; ${todos.length} for the operator: ${todos.join(", ")}` : "";
  jobEvent(core, job, at, "job.done", `${job.id} done: ${what}${asked}`, true);
}

/** J3 (§6.2.5): a job that is ready goes to a worker, for a lease. In the caller's transaction. */
export function leaseRow(core: Core, job: Job, worker: string, moment: Moment): Job {
  const ledger = core.ctx.ledger;
  // The lease is read at each lease: a change of the setting reaches the next worker and no job before it.
  const until = iso(moment.ms + core.limits().leaseMinutes * 60_000);
  changeJob(ledger, job.id, { status: "leased", leasedBy: worker, leaseUntil: until, error: null, attempts: job.attempts + 1 });
  keepLastKind(ledger, job.kind);
  startAttempt(ledger, job, worker, moment.at);
  const leased = jobById(ledger, job.id) ?? job;
  jobEvent(core, leased, moment.at, "job.leased", `${job.id} leased by ${worker} (attempt ${leased.attempts})`, true);
  return leased;
}

/** The end of an attempt as the transitions hand it to the attempt's row (§6.11). */
export interface AttemptEnd {
  endedAt: string;
  wallMs: number | null;
  /** What ended it, as far as a worker said. */
  error: string | null;
}

function attemptEnd(ledger: Ledger, job: Job, endedAt: string, error: string | null): AttemptEnd {
  return { endedAt, wallMs: attemptTime(ledger, job, endedAt), error };
}

/**
 * J5, J6 and J7 (§6.2.6, §6.2.7): the attempt of a leased job ended badly. While the job has attempts
 * left it goes back in the queue with a backoff; at the last it is `failed`; and when the operator asked
 * for its cancellation it is `cancelled`, with its children.
 *
 * `ranOut` says the lease ended the attempt and no report did. The attempt then ended when the lease ran
 * out, and not when somebody noticed: an attempt never counts for more than its lease.
 */
export function release(core: Core, job: Job, reason: string, moment: Moment, ranOut: boolean): void {
  const ledger = core.ctx.ledger;
  const said = cut(reason.trim(), REASON_CHARS);
  const end = attemptEnd(ledger, job, ranOut && job.leaseUntil !== null ? job.leaseUntil : moment.at, said);
  if (job.cancelRequested) {
    cancelLeased(core, job, moment.at, end);
    return;
  }
  // How the attempt ended says who ended it: the lease, or a worker that reported (§6.11).
  endAttempt(ledger, job, ranOut ? "lease-expired" : "failed", end.endedAt, end.wallMs, end.error);
  const error = `after ${job.attempts} attempt${job.attempts === 1 ? "" : "s"}: ${said}`;
  const cleared = { leaseUntil: null, leasedBy: null };
  if (job.attempts < job.maxAttempts) {
    // The backoff is read at each release (D49).
    const minutes = backoffMinutes(core.limits(), job.attempts);
    changeJob(ledger, job.id, { status: "queued", availableAt: iso(moment.ms + minutes * 60_000), error, ...cleared });
    jobEvent(core, job, moment.at, "job.requeued", `${job.id} back in the queue, next attempt in ${minutes} min (${error})`, true);
    return;
  }
  changeJob(ledger, job.id, { status: "failed", doneAt: moment.at, error, ...cleared });
  jobEvent(core, job, moment.at, "job.failed", `${job.id} failed ${error}`, true);
}

/** J7 (§6.2.9): a leased job whose cancellation was asked for ends `cancelled`, and its children follow. */
export function cancelLeased(core: Core, job: Job, at: string, end: AttemptEnd): void {
  const ledger = core.ctx.ledger;
  endAttempt(ledger, job, "cancelled", end.endedAt, end.wallMs, end.error);
  changeJob(ledger, job.id, { status: "cancelled", doneAt: at, error: null, leaseUntil: null, leasedBy: null });
  jobEvent(core, job, at, "job.cancelled", `${job.id} cancelled by the operator`, true);
  cascade(core, job, at);
}

/** J10 and J13: a job that is not with a worker is cancelled at once. */
export function cancelOpen(core: Core, job: Job, at: string): void {
  changeJob(core.ctx.ledger, job.id, { status: "cancelled", doneAt: at });
  jobEvent(core, job, at, "job.cancelled", `${job.id} cancelled by the operator`, true);
}

/**
 * J11: a worker holds the job, and nobody here can stop its session. The cancellation is asked for, and
 * ends the job at the report or when the lease runs out. A job is asked for once: asked for already,
 * nothing is written. Says whether it was marked now.
 */
export function askCancel(core: Core, job: Job, at: string): boolean {
  if (job.cancelRequested) return false;
  changeJob(core.ctx.ledger, job.id, { cancelRequested: 1 });
  jobEvent(core, job, at, "job.cancelled", `${job.id}: cancel asked while ${job.leasedBy} holds it`, true);
  return true;
}

/** The cascade (§6.2.9): the children of a job that became `cancelled` follow, and their own children with them. */
export function cascade(core: Core, parent: Job, at: string): void {
  const ledger = core.ctx.ledger;
  const seen = new Set<string>([parent.id]);
  const parents = [parent.id];
  for (let index = 0; index < parents.length; index += 1) {
    const children = query(ledger, `SELECT ${JOB_COLUMNS} FROM jobs WHERE parentId = ? ORDER BY createdAt, id`, [parents[index]]).map(toJob);
    for (const child of children) {
      // A ring made by hand ends here.
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (child.status === "leased") askCancel(core, child, at);
      else if (OPEN.includes(child.status)) {
        cancelOpen(core, child, at);
        parents.push(child.id);
      }
      // A child that is done or cancelled already is left alone.
    }
  }
}

/** §6.2.7: ends every lease that is not after `moment`. In the caller's transaction. Returns how many it ended. */
export function endLeases(core: Core, moment: Moment): number {
  const runOut = leasesRunOut(core.ctx.ledger, moment.at);
  for (const job of runOut) release(core, job, "the lease ran out", moment, true);
  return runOut.length;
}

/** The same, as a change of its own: what it ended stays ended when the call that looked is refused after it. */
export function expireNow(core: Core): number {
  return core.commit(() => endLeases(core, momentOf(core.ctx)));
}
