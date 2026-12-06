// Not built yet: pipeline. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.6);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { PipelineDef, StepRegistry } from "./types.ts";

/** Throws ConfigError. The rule of the external steps (§6.3.11) is checked only when `steps` is given. */
export function loadPipelines(ctx: Ctx, steps?: StepRegistry): PipelineDef[] {
  throw new Error('not built yet: pipeline');
}
