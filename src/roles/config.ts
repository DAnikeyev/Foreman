// Not built yet: roles. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.5);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { Timers } from "../timers/index.ts";
import type { RoleView, Roles } from "./types.ts";

export function createRoles(ctx: Ctx): Roles {
  throw new Error('not built yet: roles');
}

/** The roles as the page and the commands list them (§6.19). */
export function roleViews(ctx: Ctx, queue: Queue, timers: Timers): RoleView[] {
  throw new Error('not built yet: roles');
}
