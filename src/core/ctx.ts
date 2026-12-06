// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Clock, Ctx } from "./types.ts";

/** The context of a company: its config, its paths, its ledger (made and migrated when it is new) and a clock. Throws ConfigError, and ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openCtx(root: string, options?: { clock?: Clock }): Ctx {
  throw new Error('not built yet: foundation');
}

export function closeCtx(ctx: Ctx): void {
  throw new Error('not built yet: foundation');
}
