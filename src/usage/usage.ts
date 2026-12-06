// Not built yet: usage. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.9);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { UsageFilter, UsageRow, UsageSummary } from "./types.ts";

/** The rows of the attempts, newest first. */
export function usageRows(ctx: Ctx, filter?: UsageFilter): UsageRow[] {
  throw new Error('not built yet: usage');
}

/** Their sums; `days` is 7 unless given. */
export function usageSummary(ctx: Ctx, filter?: UsageFilter & { days?: number }): UsageSummary {
  throw new Error('not built yet: usage');
}
