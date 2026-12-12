// The one queue (§6.2). Every unit of model work is a row of `jobs`, and this is the only thing that
// leases, releases and ends them: a tick of a run's stage and a task of a role go through the same
// door, with the same lease, the same backoff and the same attempts. The operator's to-dos are rows of
// the same table, and are never leased.
//
// The fairness rule (§6.2.4) keeps a busy pipeline from starving the roles, and the other way round:
// when a tick and a task are both ready, the kind that was leased last goes second. Which kind that is
// lives in the ledger, so workers in other processes alternate on it too.
import { isPlainRelative, query, queryOne, readSettings, Refusal, samePath } from "../core/index.ts";
import type { Ctx, Param, Row } from "../core/index.ts";
import { createAcceptance } from "./complete.ts";
import { createOperator } from "./operator.ts";
import { DEFAULT_QUEUE_LIMITS, QUEUE_SETTINGS } from "./registry.ts";
import { createSignals, existing, insertJob, jobById, lastKind, momentOf, readyJobs, titleOf, toJob, VIEW_COLUMNS } from "./rows.ts";
import type { Core, ReadyRow } from "./rows.ts";
import { endLeases, expireNow, jobEvent, leaseRow } from "./transitions.ts";
import type { EnqueueInput, Job, JobFilter, JobKind, JobStatus, JobView, LeaseOptions, Queue, QueueLimits, QueueOptions } from "./types.ts";
import { foldersOf, keepWatch, look, skippedOf } from "./watch.ts";

/** A job is listed at the most this many times when no limit is given. */
const LISTED = 200;
/** A list reads every job that is still open, and of the ended ones, which never leave their order, only as many as it can show. */
const NOT_ENDED: readonly JobStatus[] = ["queued", "parked", "leased", "open"];
const ENDED: readonly JobStatus[] = ["done", "failed", "cancelled"];

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order of two ids as a person reads them: `j-2` before `j-10`. Only an order is taken from an id, never a kind (§6.1). */
function byId(a: string, b: string): number {
  const runs = (id: string): (string | number)[] => (id.match(/\d+|\D+/g) ?? []).map((run) => (/^\d+$/.test(run) ? Number(run) : run));
  const one = runs(a);
  const two = runs(b);
  for (let index = 0; index < Math.min(one.length, two.length); index += 1) {
    if (one[index] === two[index]) continue;
    if (typeof one[index] === "number" && typeof two[index] === "number") return Number(one[index]) - Number(two[index]);
    return byText(String(one[index]), String(two[index]));
  }
  return one.length - two.length;
}

/** The oldest first: by `createdAt`, then `id`. */
function oldestFirst(a: Pick<Job, "createdAt" | "id">, b: Pick<Job, "createdAt" | "id">): number {
  return byText(a.createdAt, b.createdAt) || byId(a.id, b.id);
}

/** The one that has been ready the longest first: by `availableAt`, then the oldest. */
function waitingLongest(a: Pick<Job, "availableAt" | "createdAt" | "id">, b: Pick<Job, "availableAt" | "createdAt" | "id">): number {
  return byText(a.availableAt ?? "", b.availableAt ?? "") || oldestFirst(a, b);
}

/** §6.2.4, step 2, within a kind: what the operator or a role asked for goes first, the oldest of those first; what a timer queued goes after them. */
function servingOrder(a: Pick<Job, "origin" | "createdAt" | "id">, b: Pick<Job, "origin" | "createdAt" | "id">): number {
  return Number(a.origin === "timer") - Number(b.origin === "timer") || oldestFirst(a, b);
}

/** §6.19, the first group of the board: each kind in the order the leases serve it, together by the moment of queueing, and between a tick and a task of one moment, the tick. */
function merged(ticks: JobView[], tasks: JobView[]): JobView[] {
  const both: JobView[] = [];
  let t = 0;
  let k = 0;
  while (t < ticks.length && k < tasks.length) {
    both.push(tasks[k].createdAt < ticks[t].createdAt ? tasks[k++] : ticks[t++]);
  }
  return [...both, ...ticks.slice(t), ...tasks.slice(k)];
}

/** §6.19: where a job stands on the board. The lower, the nearer the top. */
function groupOf(job: JobView, at: string): number {
  switch (job.status) {
    case "queued":
      return job.availableAt !== null && job.availableAt <= at ? 0 : 1;
    case "parked":
      return 2;
    case "leased":
      return 3;
    case "open":
      return 4;
    default:
      return 5;
  }
}

/** A job is leased to a name, never to nobody. */
function workerName(worker: string): string {
  const name = typeof worker === "string" ? worker.trim() : "";
  if (name === "") throw new Refusal(400, "every job is leased to a name: give the worker's name");
  return name;
}

export function createQueue(ctx: Ctx, options?: QueueOptions): Queue {
  const ledger = ctx.ledger;
  const signals = createSignals(ledger);

  /** The limits in force (§6.23): what the caller reads, or else the section "queue" of the ledger over its defaults. Read at each use (D49). */
  const limits = (): QueueLimits => {
    const given = options?.limits?.();
    if (given !== undefined) return given;
    const section = readSettings(ledger, [QUEUE_SETTINGS]).queue;
    const backoff = section.backoffMinutes;
    return {
      attempts: Number(section.attempts),
      leaseMinutes: Number(section.leaseMinutes),
      backoffMinutes: Array.isArray(backoff) ? backoff.map(Number) : [...DEFAULT_QUEUE_LIMITS.backoffMinutes],
      batchMax: Number(section.batchMax),
    };
  };

  const core: Core = { ctx, limits, commit: signals.commit, wrote: signals.wrote, after: signals.after };
  const operator = createOperator(core);
  const acceptance = createAcceptance(core, { validators: options?.validators, steps: options?.acceptSteps, openTodo: operator.openTodo, checkWrites: options?.checkWrites });

  /** Whether the write-set check is on (§6.2.8): what the caller reads, else on. */
  const watched = (): boolean => options?.checkWrites?.() !== false;

  /**
   * After a lease has committed (§6.2.8) — and after any transaction of a caller's that holds the lease,
   * as the worker loop's does — what stands around the files of each job taken, for the check at its
   * report. The disk is never looked at while a transaction is open, so the look holds no ledger. The
   * lease is read again when the look is made: one undone with the transaction of the caller keeps
   * nothing.
   */
  const watch = (on: boolean, jobs: readonly Job[]): void => {
    if (!on) return;
    core.after(() => {
      for (const taken of jobs) {
        const held = jobById(ledger, taken.id);
        if (held === undefined || held.status !== "leased" || held.attempts !== taken.attempts) continue;
        const files = look(ctx.root, foldersOf(held.writes), skippedOf(ctx));
        if (files !== null) keepWatch(ctx.paths.watch, held, files);
      }
    });
  };

  function enqueue(input: EnqueueInput): Job {
    // Checked before anything is written (§6.2.13), each with the message that says what to give.
    const prompt = typeof input.prompt === "string" ? input.prompt : "";
    if (prompt.trim() === "") throw new Refusal(400, "a job needs a prompt");
    const writes: string[] = Array.isArray(input.writes) ? input.writes.map((write) => write?.path) : [];
    if (writes.length === 0) throw new Refusal(400, "a job needs at least one file to write");
    const title = titleOf(input.title);
    for (const path of writes) {
      if (typeof path !== "string" || !isPlainRelative(path)) throw new Refusal(400, `${String(path)} is not a path relative to the root`);
      // The standing instructions are the operator's alone (§6.5.7): the config files refuse the path, and the queue refuses it again.
      if (samePath(path, ctx.company.paths.instructions)) throw new Refusal(400, `${path} is the standing instructions: no job writes them`);
    }
    // Made once for ever (§6.2.11), as a to-do is: while a job with the key is there, whatever it became, that one is given back and nothing is written.
    const key = input.onceKey ?? null;
    return core.commit(() => {
      if (key !== null) {
        const there = queryOne(ledger, "SELECT id FROM jobs WHERE onceKey = ?", [key]);
        if (there !== undefined) return existing(ledger, String(there.id));
      }
      const moment = momentOf(ctx);
      const job: Job = {
        id: input.id,
        kind: input.kind,
        status: "queued",
        role: input.role,
        title,
        prompt,
        // Characters are what `String.length` counts: UTF-16 code units.
        promptChars: prompt.length,
        task: [...(input.task ?? [])],
        writes,
        origin: input.origin,
        parentId: input.parentId ?? null,
        runId: input.runId ?? null,
        stage: input.stage ?? null,
        onceKey: key,
        createdAt: moment.at,
        availableAt: moment.at,
        leaseUntil: null,
        leasedBy: null,
        attempts: 0,
        // The most attempts is copied here: a change of the setting later leaves this job as it is (§6.2.5).
        maxAttempts: limits().attempts,
        doneAt: null,
        result: null,
        error: null,
        note: null,
        cancelRequested: false,
      };
      insertJob(ledger, job);
      jobEvent(core, job, moment.at, "job.created", `${job.id} queued: ${job.role} — ${job.title} (${job.origin})`, true);
      return job;
    });
  }

  /** A list as a filter gives it: one value or many, and only the texts. */
  const listed = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === "string");

  /** The columns of a filter as SQL, over the statuses `over`: a status of the filter keeps only those it has in common with them. */
  function where(filter: JobFilter | undefined, over: readonly string[]): { sql: string; params: Param[] } {
    const clauses: string[] = [];
    const params: Param[] = [];
    /** Says whether the filter speaks of the column; when it does not, `false` and nothing is added. */
    const of = (column: "status" | "kind", value: unknown, among?: readonly string[]): boolean => {
      if (value === undefined) return false;
      const values = listed(value).filter((one) => among === undefined || among.includes(one));
      // A list that is empty keeps nothing.
      clauses.push(values.length === 0 ? "0" : `${column} IN (${values.map(() => "?").join(", ")})`);
      params.push(...values);
      return true;
    };
    if (!of("status", filter?.status, over)) {
      clauses.push(`status IN (${over.map(() => "?").join(", ")})`);
      params.push(...over);
    }
    of("kind", filter?.kind);
    for (const column of ["role", "runId", "parentId"] as const) {
      const value = filter?.[column];
      if (value === undefined) continue;
      clauses.push(`${column} = ?`);
      params.push(value);
    }
    return { sql: ` WHERE ${clauses.join(" AND ")}`, params };
  }

  /** A job as a list shows it (`JobView`, §6.19): the prompt and the task lines were not read, and are not there. A job whole is `get`. */
  function toView(row: Row): JobView {
    const { prompt: _prompt, task: _task, ...view } = toJob(row);
    return view;
  }

  const newestEnded = (a: JobView, b: JobView): number => byText(b.doneAt ?? "", a.doneAt ?? "") || byText(b.createdAt, a.createdAt) || byId(b.id, a.id);

  function list(filter?: JobFilter): JobView[] {
    const most = filter?.limit === undefined ? LISTED : Math.max(0, Math.trunc(filter.limit));
    const at = momentOf(ctx).at;
    // The open ones are few and all of them are read. Of the ended, which never leave their order, only as many as the list can show.
    const still = where(filter, NOT_ENDED);
    const groups: JobView[][] = [[], [], [], [], []];
    for (const row of query(ledger, `SELECT ${VIEW_COLUMNS} FROM jobs${still.sql}`, still.params)) {
      const job = toView(row);
      groups[groupOf(job, at)].push(job);
    }
    const endedWhere = where(filter, ENDED);
    const ended = query(ledger, `SELECT ${VIEW_COLUMNS} FROM jobs${endedWhere.sql} ORDER BY doneAt DESC, createdAt DESC LIMIT ?`, [...endedWhere.params, most]).map(toView);
    const [ready, backoff, parked, leased, open] = groups;
    return [
      ...merged(
        ready.filter((job) => job.kind === "tick").sort(servingOrder),
        ready.filter((job) => job.kind !== "tick").sort(servingOrder),
      ),
      ...backoff.sort(waitingLongest),
      ...parked.sort(oldestFirst),
      ...leased.sort(oldestFirst),
      ...open.sort(oldestFirst),
      ...ended.sort(newestEnded),
    ].slice(0, most);
  }

  /** Why a job cannot be leased now (§6.2.13); null when it is ready. */
  function notReady(job: Job, at: string): string | null {
    if (job.status === "leased") return job.leasedBy === null ? "it is leased" : `it is leased by ${job.leasedBy}`;
    if (job.status !== "queued") return `it is ${job.status}`;
    return job.availableAt !== null && job.availableAt > at ? `it is queued until ${job.availableAt}` : null;
  }

  /** Whether the lease takes a job by its role (§6.2.4, §6.12): only one role may be asked for, or some roles and not others — a job with no role, which no ready job has, goes to a lease that names no list. */
  const ofARole = (options: LeaseOptions, job: Pick<ReadyRow, "role">): boolean =>
    (options.roles === undefined || (job.role !== null && options.roles.includes(job.role))) &&
    (options.exceptRoles === undefined || job.role === null || !options.exceptRoles.includes(job.role));

  /** Steps 2 to 4 of a lease: the ready job that goes first by the rule, narrowed by the filter; undefined when there is none. */
  function firstReady(options: LeaseOptions, at: string): Job | undefined {
    // The oldest ready tick and the oldest ready task.
    const ready = readyJobs(ledger, options.role, at).filter((job) => (options.kind === undefined || job.kind === options.kind) && ofARole(options, job));
    const tick = ready.filter((job) => job.kind === "tick").sort(servingOrder)[0];
    const task = ready.filter((job) => job.kind === "task").sort(servingOrder)[0];
    // The fairness rule: the kind leased last goes second. When nothing was ever leased, the tick goes first: it holds a run.
    const last = lastKind(ledger);
    const chosen = tick === undefined ? task : task === undefined ? tick : last === "tick" ? task : tick;
    return chosen === undefined ? undefined : existing(ledger, chosen.id);
  }

  /** Up to `count` jobs in one transaction: each is the job a call of its own would take then, so the fairness rule holds inside a batch as it holds between calls. */
  function leaseMany(options: LeaseOptions, count: number): Job[] {
    const worker = workerName(options.worker);
    const most = limits().batchMax;
    // Said before anything is ended or leased: a call that asks for too much changes nothing.
    if (!Number.isInteger(count) || count < 1 || count > most) {
      throw new Refusal(400, `one call leases 1 to ${most} jobs (queue.batchMax): this one asked for ${count}`);
    }
    // Whether the write-set check is on is read before anything is leased, inside the transaction: a stored value that is wrong leases nothing, as a wrong limit leases nothing.
    const { leased, on } = core.commit(() => {
      const on = watched();
      const moment = momentOf(ctx);
      // 1. What ran out is ended first.
      endLeases(core, moment);
      const leased: Job[] = [];
      while (leased.length < count) {
        const chosen = firstReady(options, moment.at);
        if (chosen === undefined) break;
        leased.push(leaseRow(core, chosen, worker, moment));
      }
      return { leased, on };
    });
    watch(on, leased);
    return leased;
  }

  function leaseNext(options: LeaseOptions): Job | null {
    return leaseMany(options, 1)[0] ?? null;
  }

  function lease(id: string, worker: string): Job {
    const name = workerName(worker);
    // A change of its own: what it ended stays ended when this call is refused after it, as its message says.
    expireNow(core);
    const { leased, on } = core.commit(() => {
      const on = watched();
      const moment = momentOf(ctx);
      const job = existing(ledger, id);
      const why = notReady(job, moment.at);
      if (why !== null) throw new Refusal(409, `${id} cannot be leased now: ${why}`);
      return { leased: leaseRow(core, job, name, moment), on };
    });
    watch(on, [leased]);
    return leased;
  }

  function oldestReady(): Job | undefined {
    const ready = readyJobs(ledger, undefined, momentOf(ctx).at);
    // The one that has been ready the longest, and of one moment the oldest.
    const oldest = ready.reduce<ReadyRow | undefined>(
      (best, row) => (best === undefined || waitingLongest(row, best) < 0 ? row : best),
      undefined,
    );
    return oldest === undefined ? undefined : jobById(ledger, oldest.id);
  }

  return {
    enqueue,
    get: (id) => jobById(ledger, id),
    list,
    leaseNext,
    leaseMany,
    lease,
    complete: acceptance.complete,
    fail: acceptance.fail,
    expire: () => expireNow(core),
    ...operator,
    oldestReady,
    onChange: signals.listen,
    limits,
  };
}
