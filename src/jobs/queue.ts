// Not built yet: jobs. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.3);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Queue, QueueOptions } from "./types.ts";

export function createQueue(ctx: Ctx, options?: QueueOptions): Queue {
  throw new Error('not built yet: jobs');
}
