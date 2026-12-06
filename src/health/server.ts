// Not built yet: health. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.8);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Finding } from "./types.ts";

/** What the probe of the port turned into: `answer` is the JSON that answered, or null when nothing did. */
export function serverFinding(ctx: Ctx, port: number, answer: unknown): Finding | null {
  throw new Error('not built yet: health');
}
