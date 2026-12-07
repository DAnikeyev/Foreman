// The worker loop (§6.13) and the table that keeps it: `workers`, one row a worker's name. The loop is
// what the `worker` command asks: it hands a session one job at a time and says when to stop, so that
// no session works through a long queue in one context, and any number of sessions work at once
// without colliding: each job is leased through the queue, under the name of the worker.
//
// What is kept is kept by name in the ledger and never in a session. A session that was restarted
// finds the job it holds and the sitting it is in, and a stop asked for while it was away is said at
// its next call, once.
import { execute, iso, now, query, queryOne, readSettings, Refusal, tx } from "../core/index.ts";
import type { Ctx, Ledger } from "../core/index.ts";
import type { Job, JobHandout, Queue } from "../jobs/index.ts";
import { WORKER_SETTINGS } from "./registry.ts";
import type { WorkerOptions, WorkerStep, WorkerSteps, WorkerView } from "./types.ts";

const NOTE_VISIT = "INSERT INTO workers (name, lastVisitAt) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET lastVisitAt = excluded.lastVisitAt";
const READ_ONE =
  "SELECT sittingStartedAt, sittingMaxJobs, sittingMaxMinutes, jobsTaken, stopRequested FROM workers WHERE name = ?";
const OPEN_SITTING = "UPDATE workers SET sittingStartedAt = ?, sittingMaxJobs = ?, sittingMaxMinutes = ?, jobsTaken = 0 WHERE name = ?";
const CLOSE_SITTING = "UPDATE workers SET sittingStartedAt = NULL, sittingMaxJobs = NULL, sittingMaxMinutes = NULL, jobsTaken = 0 WHERE name = ?";
const SPENT_STOP =
  "UPDATE workers SET stopRequested = 0, sittingStartedAt = NULL, sittingMaxJobs = NULL, sittingMaxMinutes = NULL, jobsTaken = 0 WHERE name = ?";
const TOOK_ONE = "UPDATE workers SET jobsTaken = jobsTaken + 1 WHERE name = ?";
const ASK_ONE = "INSERT INTO workers (name, stopRequested) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET stopRequested = 1";
const ASK_ALL = "UPDATE workers SET stopRequested = 1";
const NAMES = "SELECT name FROM workers ORDER BY name";
/** A job the name holds: leased to it, its lease not over, and not asked to be cancelled (§6.13, step 3). */
const HELD_BY =
  "SELECT id FROM jobs WHERE status = 'leased' AND leasedBy = ? AND leaseUntil IS NOT NULL AND leaseUntil > ? AND cancelRequested = 0 ORDER BY createdAt, id LIMIT 1";
const LEASED = "SELECT leasedBy, id FROM jobs WHERE status = 'leased' AND leasedBy IS NOT NULL ORDER BY createdAt, id";

const MINUTE = 60_000;

/** A sitting as it is kept: when it opened, its two budgets, and how many jobs it took. */
interface Sitting {
  startedAt: string;
  maxJobs: number;
  maxMinutes: number;
  jobsTaken: number;
}

interface WorkerRow {
  sitting: Sitting | null;
  stopRequested: boolean;
}

function rowOf(ledger: Ledger, name: string): WorkerRow | undefined {
  const row = queryOne(ledger, READ_ONE, [name]);
  if (row === undefined) return undefined;
  return {
    sitting:
      typeof row.sittingStartedAt === "string"
        ? { startedAt: row.sittingStartedAt, maxJobs: Number(row.sittingMaxJobs), maxMinutes: Number(row.sittingMaxMinutes), jobsTaken: Number(row.jobsTaken) }
        : null,
    stopRequested: row.stopRequested === 1,
  };
}

/** A job as a worker is handed it: whole, with its prompt, and without its result. */
function handout(job: Job): JobHandout {
  const { result: _result, ...given } = job;
  return given;
}

/** What bounds the sitting that opens (§6.13, step 4). */
interface Budget {
  maxJobs: number;
  maxMinutes: number;
}

/** The budgets of a sitting: a flag when the worker gives one, else the setting it stands for (§6.23). A flag is held to the range of its setting, for the bound is the point of a sitting. */
function budgetOf(ledger: Ledger, options: WorkerOptions): Budget {
  const pick = (given: number | undefined, key: "maxJobs" | "maxMinutes", flag: string): number => {
    const field = WORKER_SETTINGS.fields.find((one) => one.key === key);
    const least = field?.min ?? 1;
    const most = field?.max ?? 1;
    if (given === undefined) return Number(readSettings(ledger, [WORKER_SETTINGS]).worker[key]);
    if (typeof given !== "number" || !Number.isInteger(given) || given < least || given > most) {
      throw new Refusal(400, `${flag} must be a whole number from ${least} to ${most} (got ${typeof given === "number" ? String(given) : JSON.stringify(given)})`);
    }
    return given;
  };
  return { maxJobs: pick(options.maxJobs, "maxJobs", "--max-jobs"), maxMinutes: pick(options.maxMinutes, "maxMinutes", "--max-minutes") };
}

/** §6.13, step 5: the sitting took its jobs, or lasted its minutes. */
function spent(sitting: Sitting, atMs: number): boolean {
  return sitting.jobsTaken >= sitting.maxJobs || atMs - Date.parse(sitting.startedAt) >= sitting.maxMinutes * MINUTE;
}

export function createWorkerSteps(ctx: Ctx, queue: Queue): WorkerSteps {
  const ledger = ctx.ledger;

  /** A worker is a name, never nobody: every job is leased to one. */
  function nameOf(as: string | undefined): string {
    const name = typeof as === "string" ? as.trim() : "";
    if (name === "") throw new Refusal(400, "worker needs --as <your worker name>: every job is leased to a name");
    return name;
  }

  function step(options: WorkerOptions): WorkerStep {
    const name = nameOf(options.as);
    return tx(ledger, (): WorkerStep => {
      const atMs = ctx.clock();
      const at = iso(atMs);
      // 1. Every call is a visit, whatever it answers: health counts from the last one (§6.20).
      execute(ledger, NOTE_VISIT, [name, at]);
      let row = rowOf(ledger, name);
      // 2. A stop asked for is said once and spent with it. The sitting does not outlive a stop.
      if (row?.stopRequested === true) {
        execute(ledger, SPENT_STOP, [name]);
        return { ok: true, stop: true, reason: "stopped-by-operator" };
      }
      // 3. The job the name holds is handed out again, with no new lease and no new attempt: a session that was restarted finishes it and reports.
      const held = queryOne(ledger, HELD_BY, [name, at]);
      const job = held === undefined ? undefined : queue.get(String(held.id));
      if (job !== undefined) return { ok: true, stop: false, job: handout(job) };
      // 4. A sitting that is not open opens now, with the budgets of this call. An open one keeps its own: a setting changed meanwhile moves the next sitting, not this one.
      if (row === undefined || row.sitting === null) {
        const budget = budgetOf(ledger, options);
        execute(ledger, OPEN_SITTING, [at, budget.maxJobs, budget.maxMinutes, name]);
        row = { sitting: { startedAt: at, ...budget, jobsTaken: 0 }, stopRequested: false };
      } else if (spent(row.sitting, atMs)) {
        // 5. The budget is spent: the worker is told to stop, and its next call opens a fresh sitting.
        execute(ledger, CLOSE_SITTING, [name]);
        return { ok: true, stop: true, reason: "sitting-limit" };
      }
      // 6. One job, through the same door as every worker. None is ready: the sitting is closed, and the next call opens a fresh one.
      const leased = queue.leaseNext({ worker: name, role: options.role });
      if (leased === null) {
        execute(ledger, CLOSE_SITTING, [name]);
        return { ok: true, stop: true, reason: "queue-empty" };
      }
      execute(ledger, TOOK_ONE, [name]);
      return { ok: true, stop: false, job: handout(leased) };
    });
  }

  function stop(name?: string): string[] {
    if (name === undefined) {
      // Every worker the ledger knows, and nobody else: one who never came has no row to be told by.
      return tx(ledger, () => {
        execute(ledger, ASK_ALL);
        return query(ledger, NAMES).map((row) => String(row.name));
      });
    }
    const worker = typeof name === "string" ? name.trim() : "";
    // An empty name stops nobody: to read it as "everybody" would stop them all over a name that was never given.
    if (worker === "") {
      throw new Refusal(400, "worker stop needs a worker's name after --as, or no --as at all to stop every worker");
    }
    return tx(ledger, () => {
      // The row is made when there is none: a worker that has not come yet is told at its first call.
      execute(ledger, ASK_ONE, [worker]);
      return [worker];
    });
  }

  function visit(as: string): void {
    // The first visit makes the row and a later one moves the moment. No sitting opens here: `tick next` and the page take a job without one.
    execute(ledger, NOTE_VISIT, [nameOf(as), now(ctx)]);
  }

  function list(): WorkerView[] {
    const holding = new Map<string, string[]>();
    for (const row of query(ledger, LEASED)) {
      const name = String(row.leasedBy);
      holding.set(name, [...(holding.get(name) ?? []), String(row.id)]);
    }
    return query(ledger, "SELECT name, lastVisitAt, sittingStartedAt, jobsTaken FROM workers ORDER BY name").map((row) => ({
      name: String(row.name),
      lastVisitAt: typeof row.lastVisitAt === "string" ? row.lastVisitAt : null,
      sitting: typeof row.sittingStartedAt === "string" ? { startedAt: row.sittingStartedAt, jobsTaken: Number(row.jobsTaken) } : null,
      holding: holding.get(String(row.name)) ?? [],
    }));
  }

  return { step, stop, visit, list };
}
