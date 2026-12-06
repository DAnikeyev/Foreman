// Not built yet: health. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.8);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Health, HealthCheck, HealthInput } from "./types.ts";

/** Never throws for a wrong config file: that is the finding "config.invalid". */
export function assessHealth(ctx: Ctx, input: HealthInput, checks?: readonly HealthCheck[]): Health {
  throw new Error('not built yet: health');
}
