// Not built yet: transports. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.7);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { WorkerSteps } from "./types.ts";

export function createWorkerSteps(ctx: Ctx, queue: Queue): WorkerSteps {
  throw new Error('not built yet: transports');
}
