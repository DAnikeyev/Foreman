// The rows of §6.16 that change the queue: take a job, report one, cancel, park, retry, a task, a
// to-do, and Run now. The page and a worker's session go through the same door as the command line:
// each row calls the one function that the command of its row calls.
import { isRecord, Refusal } from "../core/index.ts";
import type { Job, JobHandout, ReportedUsage } from "../jobs/index.ts";
import { reportedUsage } from "../jobs/index.ts";
import { createTask } from "../roles/index.ts";
import { mayText, only, shown, text, worker } from "./handlers.ts";
import type { Row } from "./handlers.ts";
import { HttpError } from "./security.ts";

/** The place a message about a body names. */
const at = (path: string): string => `POST ${path}`;

/** A job as a worker is handed it: whole, with its prompt, and without its result. */
function handout(job: Job): JobHandout {
  const { result: _result, ...given } = job;
  return given;
}

/**
 * What the harness counted, as the body gives it (§6.11): the JSON itself, checked as `--usage` checks
 * it. The path of a file is the command line's road alone. Throws HttpError (400).
 */
function usageOf(body: Record<string, unknown>, where: string): ReportedUsage | undefined {
  if (body.usage === undefined) return undefined;
  if (!isRecord(body.usage)) {
    throw new HttpError(400, `${where}: the usage must be a JSON object with model, inputTokens and outputTokens; it may hold cachedTokens, reasoningTokens and costUsd`);
  }
  try {
    return reportedUsage(body.usage);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    throw new HttpError(400, `${where}: ${error.message}`);
  }
}

export const QUEUE: Row[] = [
  {
    method: "POST",
    path: "/api/jobs/next",
    body: '{ as: string, role?: string, kind?: "tick" or "task" }',
    response: "{ job }: a JobHandout; or { none: true }",
    token: true,
    handle: ({ deps, body }) => {
      const where = at("/api/jobs/next");
      only(body, ["as", "role", "kind"], where);
      const as = worker(body, where);
      const role = mayText(body, "role", where);
      const kind = mayText(body, "kind", where);
      if (kind !== undefined && kind !== "tick" && kind !== "task") throw new HttpError(400, `${where}: kind must be "tick" or "task" (got ${shown(kind)})`);
      // The visit is noted before the lease, as `tick next` notes it (§6.13): every road by which a job is taken is a visit for health.
      deps.workerSteps.visit(as);
      const job = deps.queue.leaseNext({ worker: as, role, kind });
      return job === null ? { none: true } : { job: handout(job) };
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/lease",
    body: "{ as: string }",
    response: "{ job }: a JobHandout",
    token: true,
    handle: ({ deps, body, params }) => {
      const where = at("/api/jobs/{id}/lease");
      only(body, ["as"], where);
      const as = worker(body, where);
      // Noted first, whatever the lease answers (§6.13).
      deps.workerSteps.visit(as);
      return { job: handout(deps.queue.lease(params.id, as)) };
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/done",
    body: "{ ok: true, file: string, usage?: object }, { ok: false, error: string }, or, for a to-do, { note?: string }",
    response: "{ job }",
    token: true,
    handle: async ({ deps, body, params }) => {
      const where = at("/api/jobs/{id}/done");
      only(body, ["ok", "file", "error", "note", "usage"], where);
      const id = params.id;
      // A usage goes with a report that is accepted, as `--usage` goes with `--ok` alone (§6.11).
      if (body.usage !== undefined && body.ok !== true) throw new HttpError(400, `${where}: usage goes with ok true alone`);
      if (!("ok" in body)) {
        // A to-do is ended with a note alone. A tick or a task is reported, and a body without ok is refused before anything is done (§6.16).
        const job = deps.queue.get(id);
        if (job === undefined) throw new Refusal(404, `no job ${id}`);
        if (job.kind !== "todo") throw new HttpError(400, `${id} is ${job.kind}, not a to-do: give ok and a file, or ok false and the error`);
        return { job: deps.queue.finishTodo(id, mayText(body, "note", where)) };
      }
      if (body.ok === true) return { job: await deps.queue.complete(id, text(body, "file", where), usageOf(body, where)) };
      if (body.ok === false) return { job: deps.queue.fail(id, text(body, "error", where)) };
      throw new HttpError(400, `${where}: ok must be true or false (got ${shown(body.ok)})`);
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/cancel",
    body: "{}",
    response: "{ job }",
    token: true,
    handle: (request) => {
      only(request.body, [], at("/api/jobs/{id}/cancel"));
      return { job: request.deps.queue.cancel(request.params.id) };
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/park",
    body: "{}",
    response: "{ job }",
    token: true,
    handle: (request) => {
      only(request.body, [], at("/api/jobs/{id}/park"));
      return { job: request.deps.queue.park(request.params.id) };
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/retry",
    body: "{}",
    response: "{ job }",
    token: true,
    handle: (request) => {
      only(request.body, [], at("/api/jobs/{id}/retry"));
      return { job: request.deps.queue.retry(request.params.id) };
    },
  },
  {
    method: "POST",
    path: "/api/jobs/{id}/wake",
    body: "{}",
    response: "{ pid }: the process the wake command started (§6.12)",
    token: true,
    handle: async ({ deps, body, params }) => {
      only(body, [], at("/api/jobs/{id}/wake"));
      // Without a wake command in company.json there is nothing to run, and the page shows no control (§6.12).
      if (deps.wakeWorker === null) {
        throw new Refusal(409, "the company gives no wake command: put commands.wake in company/config/company.json, a command line as transports.json writes one");
      }
      return deps.wakeWorker(params.id);
    },
  },
  {
    method: "POST",
    path: "/api/tasks",
    body: "{ role: string, task?: string, title?: string, parent?: string, as?: string }",
    response: "{ job }",
    token: true,
    handle: ({ ctx, deps, body }) => {
      const where = at("/api/tasks");
      only(body, ["role", "task", "title", "parent", "as"], where);
      return {
        job: createTask(ctx, deps.queue, {
          role: text(body, "role", where),
          task: mayText(body, "task", where),
          title: mayText(body, "title", where),
          parent: mayText(body, "parent", where),
          as: mayText(body, "as", where),
          origin: "operator",
        }),
      };
    },
  },
  {
    method: "POST",
    path: "/api/todos",
    body: "{ title: string, note?: string }",
    response: "{ job }",
    token: true,
    handle: ({ deps, body }) => {
      const where = at("/api/todos");
      only(body, ["title", "note"], where);
      return { job: deps.queue.openTodo({ title: text(body, "title", where), note: mayText(body, "note", where), origin: "operator" }) };
    },
  },
  {
    method: "POST",
    path: "/api/roles/{id}/run",
    body: "{ task?: string, title?: string }",
    response: "{ job }: a task of the role, queued now",
    token: true,
    handle: ({ ctx, deps, body, params }) => {
      const where = at("/api/roles/{id}/run");
      only(body, ["task", "title"], where);
      // **Run now** on a role is of origin "role" (§6.2.2).
      return {
        job: createTask(ctx, deps.queue, { role: params.id, task: mayText(body, "task", where), title: mayText(body, "title", where), origin: "role" }),
      };
    },
  },
];
