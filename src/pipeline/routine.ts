// Not built yet: pipeline. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.6);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { TimerDefinition } from "../timers/index.ts";

/** §6.4.7. */
export function routineTimer(ctx: Ctx): TimerDefinition {
  throw new Error('not built yet: pipeline');
}
