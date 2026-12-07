// What the operator does with a job, and the to-dos that wait for them (§6.2.9 to §6.2.11): cancel,
// with the cascade that takes the children; park and retry, which hold a task and start it again; and
// the to-dos, which nobody leases.
//
// A to-do with a key is opened once for ever: the unique index of the ledger is the guard, so two
// processes cannot open one twice, and whatever the first became it is the one that is given back.
import { nextId, query, queryOne, Refusal } from "../core/index.ts";
import { changeJob, existing, insertJob, JOB_COLUMNS, momentOf, titleOf, toJob } from "./rows.ts";
import type { Core } from "./rows.ts";
import { askCancel, cancelOpen, cascade, doneEvent, jobEvent, OPEN } from "./transitions.ts";
import type { Job, Queue, TodoInput } from "./types.ts";

/** The part of `Queue` that is the operator's. */
export function createOperator(core: Core): Pick<Queue, "cancel" | "park" | "retry" | "openTodo" | "finishTodo" | "cancelRunJobs"> {
  const { ctx } = core;
  const ledger = ctx.ledger;

  function cancel(id: string): Job {
    return core.commit(() => {
      const moment = momentOf(ctx);
      const job = existing(ledger, id);
      if (job.status === "leased") {
        // The operator cannot stop a worker's session: the job ends at its report or when its lease runs out (J11).
        askCancel(core, job, moment.at);
      } else if (OPEN.includes(job.status)) {
        cancelOpen(core, job, moment.at);
        cascade(core, job, moment.at);
      } else {
        throw new Refusal(409, `${id} is ${job.status}: only a queued, leased, parked, failed or open job can be cancelled`);
      }
      return existing(ledger, id);
    });
  }

  function park(id: string): Job {
    return core.commit(() => {
      const moment = momentOf(ctx);
      const job = existing(ledger, id);
      // In this order (§6.2.10): with a worker; a tick, which is its run's to hold; then any other status.
      if (job.status === "leased") throw new Refusal(409, `${id} is with ${job.leasedBy}: wait for its report, or cancel it`);
      if (job.kind === "tick") throw new Refusal(409, `${id} is a tick of run ${job.runId}: cancel or retry the run`);
      if (job.status !== "queued" && job.status !== "failed") throw new Refusal(409, `${id} is ${job.status}: only a queued or failed job can be parked`);
      // Held until the operator makes it ready: nothing leases a job that is not queued.
      changeJob(ledger, id, { status: "parked", availableAt: null });
      jobEvent(core, job, moment.at, "job.parked", `${id} parked by the operator`, false);
      return existing(ledger, id);
    });
  }

  function retry(id: string): Job {
    return core.commit(() => {
      const moment = momentOf(ctx);
      const job = existing(ledger, id);
      const only = `${id} is ${job.status}: only a queued, parked or failed task can be retried`;
      if (job.kind === "todo") throw new Refusal(409, only);
      if (job.kind === "tick") {
        // A tick is its run's: a run that failed is retried, and it makes a new tick (§6.3.10).
        const runId = job.runId ?? "";
        const found = runId === "" ? undefined : queryOne(ledger, "SELECT status FROM runs WHERE id = ?", [runId])?.status;
        const status = typeof found === "string" ? found : "unknown";
        if (status === "failed") throw new Refusal(409, `${id} is a tick of run ${runId}, which is failed: retry the run with "${ctx.company.cli} run retry ${runId}"`);
        throw new Refusal(409, `${id} is a tick of run ${runId}, which is ${status}: a tick is never retried by itself`);
      }
      if (job.status !== "queued" && job.status !== "parked" && job.status !== "failed") throw new Refusal(409, only);
      // A fresh cycle: the count starts again, the job is ready at once, and what went wrong is forgotten.
      changeJob(ledger, id, { status: "queued", attempts: 0, availableAt: moment.at, error: null, doneAt: null });
      jobEvent(core, job, moment.at, "job.retried", `${id} retried by the operator`, false);
      return existing(ledger, id);
    });
  }

  function openTodo(input: TodoInput): Job {
    return core.commit(() => {
      // Once for ever (§6.2.11): while a job with the key is there, whatever it became, that one is given back and nothing is written.
      const key = input.onceKey ?? null;
      if (key !== null) {
        const there = queryOne(ledger, "SELECT id FROM jobs WHERE onceKey = ?", [key]);
        if (there !== undefined) return existing(ledger, String(there.id));
      }
      const moment = momentOf(ctx);
      const title = titleOf(input.title);
      const job: Job = {
        id: nextId(ctx, "job"),
        kind: "todo",
        status: "open",
        role: null,
        title,
        prompt: null,
        promptChars: null,
        // The lines the operator is asked; left out, the title is the one line.
        task: input.task !== undefined && input.task.length > 0 ? [...input.task] : [title],
        writes: [],
        origin: input.origin,
        parentId: input.parentId ?? null,
        runId: null,
        stage: null,
        onceKey: key,
        createdAt: moment.at,
        availableAt: null,
        leaseUntil: null,
        leasedBy: null,
        attempts: 0,
        maxAttempts: 0,
        doneAt: null,
        result: null,
        error: null,
        note: input.note ?? null,
        cancelRequested: false,
      };
      insertJob(ledger, job);
      jobEvent(core, job, moment.at, "job.opened", `${job.id} opened for the operator: ${title} (${job.origin})`, false);
      return job;
    });
  }

  function finishTodo(id: string, note?: string): Job {
    return core.commit(() => {
      const moment = momentOf(ctx);
      const job = existing(ledger, id);
      if (job.status !== "open") throw new Refusal(409, `${id} is ${job.status}, not open`);
      // Without a note, what was said of the to-do stays: where it came from is for the operator to read.
      const said = typeof note === "string" && note.trim() !== "" ? note.trim() : job.note;
      changeJob(ledger, id, { status: "done", doneAt: moment.at, note: said });
      doneEvent(core, job, moment.at, []);
      return existing(ledger, id);
    });
  }

  function cancelRunJobs(runId: string): number {
    return core.commit(() => {
      const moment = momentOf(ctx);
      const sql = `SELECT ${JOB_COLUMNS} FROM jobs WHERE runId = ? AND kind = 'tick' AND status IN ('queued', 'leased') ORDER BY createdAt, id`;
      let touched = 0;
      for (const tick of query(ledger, sql, [runId]).map(toJob)) {
        // A tick that waits has made nothing, but what it may have is taken with it, as for any cancelled job.
        if (tick.status === "leased") {
          if (askCancel(core, tick, moment.at)) touched += 1;
        } else {
          cancelOpen(core, tick, moment.at);
          cascade(core, tick, moment.at);
          touched += 1;
        }
      }
      // Asked for again, a job a worker holds is left alone: the call is the same as the first time.
      return touched;
    });
  }

  return { cancel, park, retry, openTodo, finishTodo, cancelRunJobs };
}
