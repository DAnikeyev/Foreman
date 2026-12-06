// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Clock, Ctx } from "./types.ts";

/** A moment as text: UTC, YYYY-MM-DDTHH:MM:SS.sssZ. */
export function iso(ms: number): string {
  throw new Error('not built yet: foundation');
}

/** `iso(ctx.clock())`. */
export function now(ctx: Ctx): string {
  throw new Error('not built yet: foundation');
}

/** The clock of the machine: what `openCtx` takes when none is given. */
export function systemClock(): Clock {
  throw new Error('not built yet: foundation');
}
