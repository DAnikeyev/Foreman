// Not built yet: roles. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.5);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Job, Queue } from "../jobs/index.ts";
import type { TimerDefinition } from "../timers/index.ts";
import type { Roles, TaskInput } from "./types.ts";

/** §6.10. One transaction. Throws ConfigError, and Refusal (400, 403, 404, 409). A task of a role that is not in the file is refused before anything is written, with the refusal of `Roles.get` (404); it is the same for `task add`, `POST /api/tasks`, `POST /api/roles/{id}/run` and the tool `createTask` of a handler. */
export function createTask(ctx: Ctx, queue: Queue, input: TaskInput): Job {
  throw new Error('not built yet: roles');
}

/** One timer a role (§6.4.7). */
export function roleTimers(ctx: Ctx, roles: Roles, queue: Queue): TimerDefinition[] {
  throw new Error('not built yet: roles');
}
