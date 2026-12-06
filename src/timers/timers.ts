// Not built yet: timers. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.4);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Timers } from "./types.ts";

// The one value a stub carries: a number has no body to throw. It is the doc's own (section 6.4: a look every 20 s).
export const DEFAULT_TIMER_LOOK_MS: number = 20000;

export function createTimers(ctx: Ctx): Timers {
  throw new Error('not built yet: timers');
}
