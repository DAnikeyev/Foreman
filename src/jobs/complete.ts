// The door every report goes through (§6.2.8), and the end of a job a worker could not do. Nothing is
// accepted before code has looked at it: the file the worker names must be one the job names, every file
// the job was to write must be there, not empty and not too large, what the role's validator says
// must be right, and nothing else may have changed around those files while the job was held. A
// refusal names what to fix and leaves the lease to the worker, who reports again.
//
// The acceptance is one transaction: the job, its attempt, what the accept steps queue and the event
// stand or fall together. The job is read again inside it, because the validators took time: a report
// that arrives after its lease ran out is refused (D48).
import { readFileSync, statSync } from "node:fs";
import { fillCommand, inside, query, Refusal, samePath, toRelative } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { attemptStart, attemptTime, changeJob, cut, endAttempt, existing, jobById, keepReported, momentOf, REASON_CHARS } from "./rows.ts";
import type { Core } from "./rows.ts";
import { keepRefused } from "./attempts.ts";
import { cancelLeased, doneEvent, endLeases, expireNow, release } from "./transitions.ts";
import { reportedUsage } from "./reported.ts";
import type { AcceptStep, Job, JobResult, Queue, ReportedUsage, TodoInput, ValidatorRegistry, WrittenText } from "./types.ts";
import { changedOutside, readWatch, saidOf, skippedOf } from "./watch.ts";

export interface AcceptanceOptions {
  validators?: ValidatorRegistry;
  steps?: AcceptStep[];
  /** The queue's own `openTodo`, in the transaction of the acceptance. */
  openTodo(input: TodoInput): Job;
  /** Whether the write-set check is on; on unless the caller says otherwise. */
  checkWrites?: () => boolean;
}

/** `complete` and `fail`. */
export function createAcceptance(core: Core, options: AcceptanceOptions): Pick<Queue, "complete" | "fail"> {
  const { ctx } = core;
  const ledger = ctx.ledger;

  /** The command a worker takes a job with, as the company writes it (§6.5.3). */
  const takeWith = (): string => fillCommand(ctx.company.commands.next, { cli: ctx.company.cli }, "company/config/company.json: commands.next");

  /** The job a report is about: there, model work, and with the worker that reports (§6.2.13). In the caller's transaction. */
  function jobReported(id: string): Job {
    const job = existing(ledger, id);
    if (job.kind === "todo") throw new Refusal(409, `${id} is a to-do: it is ended with "${ctx.company.cli} job done ${id}"`);
    if (job.status !== "leased") throw new Refusal(409, `${id} is ${job.status}, not leased: take it first with "${takeWith()}"`);
    return job;
  }

  const notAccepted = (id: string, problems: string[]): Refusal => new Refusal(409, `${id} is not accepted: ${problems.join("; ")}`);

  /** Step 2: the file the worker named, under the root, must be one the job names. Gives the job's own text of the path. */
  function acceptedPath(job: Job, file: string): string {
    // A path that cannot be read as one under the root is refused as a file the job does not name: the message then says what to write.
    let under: string | undefined;
    try {
      under = typeof file === "string" ? toRelative(ctx.root, file) : undefined;
    } catch {
      under = undefined;
    }
    const found: string | undefined = under;
    const named = found === undefined ? undefined : job.writes.find((write) => samePath(write, found));
    if (named !== undefined) return named;
    throw new Refusal(409, `${job.id} is not accepted: "${typeof file === "string" ? file : String(file)}" is not a file the job names. Write ${job.writes.join(", ")}, and report one of them`);
  }

  /** Step 3, on one file: missing, empty, too large, or read. */
  function look(path: string, most: number): { text: string; bytes: number } | { problem: string } {
    try {
      const absolute = inside(ctx.root, path);
      const stat = statSync(absolute);
      // A folder where a file should be is no file, and what is too large is not read.
      if (!stat.isFile()) return { problem: "missing" };
      if (stat.size > most) return { problem: `is ${stat.size} bytes; the most a written file may be is ${most}` };
      const text = readFileSync(absolute, "utf8");
      // Whitespace alone is no report: the file is read as a validator will read it.
      if (text.trim() === "") return { problem: "empty" };
      return { text, bytes: stat.size };
    } catch {
      // Not there, a link that leaves the root, or not to be read: to the worker it is the same thing.
      return { problem: "missing" };
    }
  }

  /** What the checks leave: every file the job was to write, read, and the weight of the one that was accepted. */
  interface Checked {
    files: WrittenText[];
    bytes: number;
  }

  /** Steps 3 to 5: the built-in check on every file the job was to write, then the validator of its role (§6.8). Throws the one refusal. */
  async function checkWritten(job: Job, accepted: string): Promise<Checked> {
    const problems: string[] = [];
    const files: WrittenText[] = [];
    let bytes = 0;
    const most = ctx.company.limits.reportBytes;
    for (const path of job.writes) {
      const found = look(path, most);
      if ("problem" in found) {
        problems.push(`${path}: ${found.problem}`);
        continue;
      }
      files.push({ path, text: found.text });
      if (path === accepted) bytes = found.bytes;
    }
    // A validator is promised files that are there and are not empty: it runs when the built-in check found nothing.
    if (problems.length > 0) throw notAccepted(job.id, problems);

    // A role without a validator gets the built-in check alone.
    const validate = job.role === null ? undefined : options.validators?.get(job.role);
    if (validate === undefined) return { files, bytes };
    const found = await validate({ ctx, job, files });
    const of = `the validator of the role "${job.role}"`;
    if (!Array.isArray(found)) throw new TypeError(`${of} gave ${typeof found}, and not the list of its problems`);
    const said = found.map((one) => {
      if (typeof one !== "string" || one.trim() === "") throw new TypeError(`${of} gave ${typeof one} for a problem, and not a text`);
      return one;
    });
    if (said.length > 0) throw notAccepted(job.id, said);
    return { files, bytes };
  }

  /**
   * The write-set check (§6.2.8): the folders of the job's files as they stood at its lease and as they
   * stand now. A file that was written, added or taken away there is the worker's to answer for, unless
   * the job names it or a job that ran beside this one does. Nothing to compare with: nothing is said.
   */
  function outside(job: Job): void {
    if (options.checkWrites?.() === false) return;
    const before = readWatch(ctx.paths.watch, job);
    if (before === undefined) return;
    const since = attemptStart(ledger, job);
    const beside: string[][] = [];
    if (since !== undefined) {
      // An attempt of another job that was running at any moment since this one started (§6.11).
      const running = query(ledger, "SELECT DISTINCT jobId FROM job_attempts WHERE jobId != ? AND startedAt <= ? AND (endedAt IS NULL OR endedAt >= ?)", [job.id, momentOf(ctx).at, since]);
      for (const row of running) beside.push(jobById(ledger, String(row.jobId))?.writes ?? []);
    }
    const changed = changedOutside(before, ctx.root, job.writes, skippedOf(ctx), beside);
    if (changed.length > 0) {
      // What the message says of failing the attempt is this company's own way of it (§6.5.3).
      const fail = fillCommand(ctx.company.commands.fail, { cli: ctx.company.cli, job: job.id }, "company/config/company.json: commands.fail");
      throw notAccepted(job.id, [saidOf(changed, fail)]);
    }
  }

  /**
   * A report that is refused leaves its message on the row of the attempt that runs (§6.2.8, D100), and
   * nothing else: the job is as it was, no event is written and no listener is told. The message is the one
   * the worker got, as it got it: nothing of the row's own is put before it. It is put there once the
   * acceptance has thrown, so that what an accept step wrote is undone and the refusal stands. A report
   * for a job no worker holds keeps nothing, and a fault that is no refusal is not the report's to answer for.
   */
  function refused(id: string, refusal: Refusal): void {
    try {
      const job = jobById(ledger, id);
      if (job === undefined || job.status !== "leased") return;
      keepRefused(ledger, job, { at: momentOf(ctx).at, message: refusal.message });
    } catch {
      // The refusal is the worker's to have; a row that cannot be written now does not hide it.
    }
  }

  async function complete(id: string, file: string, reported?: ReportedUsage): Promise<Job> {
    try {
      return await accept(id, file, reported);
    } catch (error) {
      if (error instanceof Refusal) refused(id, error);
      throw error;
    }
  }

  async function accept(id: string, file: string, reported?: ReportedUsage): Promise<Job> {
    // What the worker reports of its usage is looked at for its shape before anything else: a refusal leaves the lease to the worker, as every refusal here does.
    const usage = reported === undefined ? undefined : reportedUsage(reported);
    // 1. What ran out is ended first: a report that arrives after its lease ran out is refused.
    expireNow(core);
    const job = jobReported(id);
    const accepted = acceptedPath(job, file);
    const { files, bytes } = await checkWritten(job, accepted);
    outside(job);

    // 6. One transaction. A refusal decided inside it is thrown once it has committed, so that what it wrote stays.
    let refusal: Refusal | undefined;
    core.commit(() => {
      const moment = momentOf(ctx);
      // The validators took time: a lease that ran out meanwhile ends here, and its job is not accepted.
      endLeases(core, moment);
      const held = existing(ledger, id);
      // Not leased any more, or under a lease that is not the one the report was made under: the report is late, and it ends nobody's attempt.
      if (held.status !== "leased" || held.leaseUntil !== job.leaseUntil) {
        refusal = new Refusal(409, `${id} is ${held.status}: its lease ran out while the report was checked`);
        return;
      }
      // The row of the attempt keeps what the worker reported, whether the job is accepted or ended by a cancellation that came while the report was checked: the harness counted the tokens either way (§6.11).
      if (usage !== undefined) keepReported(ledger, held, usage);
      if (held.cancelRequested) {
        cancelLeased(core, held, moment.at, { endedAt: moment.at, wallMs: attemptTime(ledger, held, moment.at), error: null });
        refusal = new Refusal(409, `${id} was cancelled by the operator while it ran`);
        return;
      }
      changeJob(ledger, id, { status: "done", doneAt: moment.at, leaseUntil: null, leasedBy: null, error: null });
      endAttempt(core, held, "done", moment.at, attemptTime(ledger, held, moment.at), null);
      // The accept steps run in this transaction (step 7): what they queue stands or falls with the job.
      const result: JobResult = { file: accepted, bytes, todos: [] };
      const done = existing(ledger, id);
      for (const step of options.steps ?? []) step({ ctx, job: done, files, result, openTodo: options.openTodo });
      changeJob(ledger, id, { result: JSON.stringify({ file: accepted, bytes, todos: [...result.todos] }) });
      doneEvent(core, done, moment.at, result.todos);
    });
    if (refusal !== undefined) throw refusal;
    return existing(ledger, id);
  }

  function fail(id: string, reason: string): Job {
    const said = typeof reason === "string" ? reason.trim() : "";
    if (said === "") throw new Refusal(400, "the reason must be a non-empty text");
    expireNow(core);
    // A cancellation asked for ends the job here (J7), and the answer is the refusal of §6.2.8, step 6.
    let refusal: Refusal | undefined;
    core.commit(() => {
      const moment = momentOf(ctx);
      const job = jobReported(id);
      if (!job.cancelRequested) {
        release(core, job, said, moment, false);
        return;
      }
      cancelLeased(core, job, moment.at, { endedAt: moment.at, wallMs: attemptTime(ledger, job, moment.at), error: cut(said, REASON_CHARS) });
      refusal = new Refusal(409, `${id} was cancelled by the operator while it ran`);
    });
    if (refusal !== undefined) throw refusal;
    return existing(ledger, id);
  }

  return { complete, fail };
}
