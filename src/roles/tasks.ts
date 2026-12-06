// A role's task (§6.10): one more unit of model work in the one queue. Its prompt is built here, once,
// when it is queued, and the job is written with it in the same transaction as the checks a delegation
// asks for: a task that is refused leaves nothing behind, not the number of an id.
//
// The grant is the operator's, and it lives in roles.json alone. A role whose `manages` names other
// roles may queue tasks for them, and only while it holds the task it was doing. The check is a
// guardrail and not a wall: every command runs as the same user, and the prompt and the board say
// what was delegated.
import { iso, nextId, Refusal, tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Job, Queue } from "../jobs/index.ts";
import type { FireOutcome, TimerDefinition } from "../timers/index.ts";
import { createRoles, waitingTasks } from "./config.ts";
import { buildTaskPrompt, jobTitle, localDay, shortTitle } from "./prompt.ts";
import type { Role, Roles, TaskInput } from "./types.ts";

/** The text given with a task as its lines: one line each, trimmed, and no empty one. */
function linesOf(text: unknown): string[] {
  return typeof text === "string" ? text.split(/\r\n|\n|\r/).map((line) => line.trim()).filter((line) => line !== "") : [];
}

/** The title when none is given (§7.5): the default task is named for the role and the day; a text is named by its first line. */
function titleOf(ctx: Ctx, role: Role, lines: string[], given: string | undefined): string {
  const said = jobTitle(given ?? "");
  if (said !== "") return said;
  if (lines.join("\n") === role.defaultTask.join("\n")) return `${role.name} — ${localDay(ctx.clock())}`;
  return shortTitle(lines[0]);
}

/** §6.10, the three checks on a delegation. In the transaction of `createTask`. Throws Refusal. */
function delegatedFrom(ctx: Ctx, queue: Queue, roles: Roles, input: TaskInput, parent: string, role: Role): Job {
  // 1. The parent is a task.
  const job = queue.get(parent);
  if (job === undefined) throw new Refusal(404, `no job ${parent}`);
  if (job.kind !== "task") throw new Refusal(409, `${parent} is a ${job.kind}, not a task: a task is delegated from a task`);
  // 2. The worker that delegates holds it: the lease is its own, still running, and nobody asked for a cancel.
  const as = typeof input.as === "string" ? input.as.trim() : "";
  if (as === "") throw new Refusal(400, `${parent} needs --as: the worker that holds it`);
  const holds = job.status === "leased" && job.leasedBy === as && job.leaseUntil !== null && job.leaseUntil > iso(ctx.clock()) && !job.cancelRequested;
  if (!holds) {
    if (job.status === "leased" && job.leasedBy !== as) throw new Refusal(409, `${parent} is leased by ${job.leasedBy ?? "nobody"}, not by ${as}`);
    throw new Refusal(409, `${parent} is ${job.status}: a task is delegated from a task you hold`);
  }
  // 3. The parent's role was granted the role asked for. The grant is read from the file as it is now.
  const manager = job.role ?? "none";
  const granted = job.role === null ? [] : roles.manages(job.role);
  if (!granted.includes(role.id)) {
    throw new Refusal(403, `${parent} is ${manager}'s, and the ${manager} role does not manage ${role.id}: it manages ${granted.length === 0 ? "no role" : granted.join(", ")}. Ask the operator`);
  }
  return job;
}

/** §6.10. One transaction. Throws ConfigError, and Refusal (400, 403, 404, 409). A task of a role that is not in the file is refused before anything is written, with the refusal of `Roles.get` (404); it is the same for `task add`, `POST /api/tasks`, `POST /api/roles/{id}/run` and the tool `createTask` of a handler. */
export function createTask(ctx: Ctx, queue: Queue, input: TaskInput): Job {
  const roles = createRoles(ctx);
  // Before anything is written, the file as it is now: a role that is not in it is refused.
  const role = roles.get(input.role);
  // A text that says nothing is no text: the default task of the role stands in its place.
  const given = linesOf(input.task);
  const lines = given.length > 0 ? given : [...role.defaultTask];
  if (lines.length === 0) throw new Refusal(400, `the ${role.id} role has no default task: give the text of the task`);
  // Without a parent the caller is the operator, and nothing is checked (§6.10).
  const parent = typeof input.parent === "string" && input.parent.trim() !== "" ? input.parent.trim() : null;
  return tx(ctx.ledger, () => {
    const from = parent === null ? null : delegatedFrom(ctx, queue, roles, input, parent, role);
    const id = nextId(ctx, "job");
    const title = titleOf(ctx, role, lines, input.title);
    const built = buildTaskPrompt(ctx, role, { id, title, lines, parent: from });
    return queue.enqueue({
      id,
      kind: "task",
      role: role.id,
      title,
      prompt: built.prompt,
      task: lines,
      writes: built.writes.map((path, index) => ({ path, shape: role.writes[index].shape })),
      origin: input.origin,
      parentId: from === null ? null : from.id,
    });
  });
}

/** What a role's schedule does when its moment comes (§6.4.7): one task of the default, and never two. */
function fireRole(ctx: Ctx, roles: Roles, queue: Queue, roleId: string): FireOutcome {
  // The file is read again here: the task queued is the default task as it is written now, and a role that is gone is an error on the timer, for the operator to see.
  const role = roles.get(roleId);
  if (role.defaultTask.length === 0) return { skipped: `the ${roleId} role has no default task` };
  if (waitingTasks(ctx, roleId) > 0) return { skipped: `a task of the ${roleId} role waits already or is with a worker` };
  const job = createTask(ctx, queue, { role: roleId, origin: "timer" });
  return { note: `task ${job.id} queued` };
}

/** One timer a role (§6.4.7). */
export function roleTimers(ctx: Ctx, roles: Roles, queue: Queue): TimerDefinition[] {
  // An action is handed the context of the transaction that spent its moment (§6.4.3), and it writes
  // through that one and not through the context here: so the task and the spent moment stand or fall
  // together, whatever process spends the moment. A composition root gives the two one context.
  return roles.list().map((role) => ({
    id: `role:${role.id}`,
    title: `${role.name}: schedule`,
    spec: role.scheduleDefault,
    fire: (now: Ctx): FireOutcome => fireRole(now, roles, queue, role.id),
  }));
}
