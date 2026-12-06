// Not built yet: pipeline. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.6);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Engine, EngineOptions, HookRegistry, StepRegistry } from "./types.ts";

// Not built yet: pipeline. The three values are the doc's own (section 7.6, the options of the engine): a number has no body to throw. The functions are not built yet: pipeline.
export const DEFAULT_ENGINE_LOOK_MS: number = 1000;
export const DEFAULT_HEARTBEAT_MS: number = 10000;
export const DEFAULT_STALE_MS: number = 600000;

export function createStepRegistry(): StepRegistry {
  throw new Error('not built yet: pipeline');
}

export function createHookRegistry(): HookRegistry {
  throw new Error('not built yet: pipeline');
}

export function createEngine(ctx: Ctx, options: EngineOptions): Engine {
  throw new Error('not built yet: pipeline');
}
