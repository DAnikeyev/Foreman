// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Ctx } from "./types.ts";

/** The next id of a kind: the company's prefix and one more than the last number. One transaction. */
export function nextId(ctx: Ctx, kind: "run" | "job"): string {
  throw new Error('not built yet: foundation');
}
