// Not built yet: health. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.8);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { HealthSweep } from "./types.ts";

export function createHealthSweep(ctx: Ctx, queue: Queue, options: { idleMinutes: () => number }): HealthSweep {
  throw new Error('not built yet: health');
}
