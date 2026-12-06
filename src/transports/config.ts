// Not built yet: transports. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.7);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { HeadlessConfig } from "./types.ts";

/** Throws ConfigError. */
export function loadTransports(ctx: Ctx): HeadlessConfig[] {
  throw new Error('not built yet: transports');
}
