// The board (§6.2.9 to §6.2.11) and the roles: what the operator does with a job from a terminal, the
// task they queue and the to-do they open. Each command calls the function the page calls for the same
// row (§6.16), so a job ends in one shape whoever ends it, and every refusal is the queue's own.
//
// The kernel knows no role: `task add` queues for the role the operator names, and who may delegate
// to whom is read from the company's file (§6.10).
import { Refusal } from "../core/index.ts";
import type { Job, JobKind, JobStatus } from "../jobs/index.ts";
import { createTask, roleViews } from "../roles/index.ts";
import { choice, noMore, whole, word } from "./args.ts";
import type { Arguments } from "./args.ts";
import type { Handler, Scope } from "./run.ts";

/** The states of a job and its kinds, as `--status` and `--kind` take them. */
const STATUSES: readonly JobStatus[] = ["queued", "leased", "done", "failed", "cancelled", "parked", "open"];
const KINDS: readonly JobKind[] = ["tick", "task", "todo"];

/** `{id}` as the only word of the command line. */
function idOf(args: Arguments): string {
  noMore(args, 1);
  return word(args, 0);
}

/** The job `{id}` names, or the refusal that says there is none (§6.2.13). */
function jobOf(scope: Scope, id: string): Job {
  const job = scope.queue.get(id);
  if (job === undefined) throw new Refusal(404, `no job ${id}`);
  return job;
}

export const boardCommands: Readonly<Record<string, Handler>> = {
  "job list": (scope, args) => {
    noMore(args, 0);
    return {
      ok: true,
      jobs: scope.queue.list({
        status: choice(args, "--status", STATUSES),
        kind: choice(args, "--kind", KINDS),
        role: args.values["--role"],
        limit: whole(args, "--limit", 1),
      }),
    };
  },

  "job show": (scope, args) => ({ ok: true, job: jobOf(scope, idOf(args)) }),

  "job cancel": (scope, args) => ({ ok: true, job: scope.queue.cancel(idOf(args)) }),

  "job park": (scope, args) => ({ ok: true, job: scope.queue.park(idOf(args)) }),

  "job retry": (scope, args) => ({ ok: true, job: scope.queue.retry(idOf(args)) }),

  "job done": (scope, args) => ({ ok: true, job: scope.queue.finishTodo(idOf(args), args.values["--note"]) }),

  "task add": (scope, args) => {
    noMore(args, 2);
    // The text may be left out: the default task of the role stands in its place (§7.5).
    // A task queued here is the operator's, a delegation included: the prompt of that one says who delegated it.
    return {
      ok: true,
      job: createTask(scope.ctx, scope.queue, {
        role: word(args, 0),
        task: args.words[1],
        title: args.values["--title"],
        parent: args.values["--parent"],
        as: args.values["--as"],
        origin: "operator",
      }),
    };
  },

  "todo add": (scope, args) => {
    noMore(args, 1);
    return { ok: true, job: scope.queue.openTodo({ title: word(args, 0), note: args.values["--note"], origin: "operator" }) };
  },

  "role list": (scope, _args) => ({ ok: true, roles: roleViews(scope.ctx, scope.queue, scope.timers) }),

  "role show": (scope, args) => {
    noMore(args, 1);
    const id = word(args, 0);
    // The refusal of a role nobody knows is the roles' own: it lists what there is.
    scope.roles.get(id);
    const role = roleViews(scope.ctx, scope.queue, scope.timers).find((one) => one.id === id);
    if (role === undefined) throw new Refusal(404, `no role "${id}"`);
    return { ok: true, role };
  },
};
