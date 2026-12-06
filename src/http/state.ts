// Not built yet: http. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.10);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { StateDocument, StateParts } from "./types.ts";

/** The keys of the state document that belong to the kernel (§6.19). */
// Not built yet: http: any read throws, as a function that is not built does.
export const KERNEL_STATE_KEYS: readonly string[] = new Proxy([] as readonly string[], {
  get(): never {
    throw new Error('not built yet: http');
  },
});

/** The kernel's keys from the parts, then a key a slice, then the main cards in their order, each rendered with the `settingsSections` of the parts in its context (§6.15). */
export function buildState(ctx: Ctx, parts: StateParts): StateDocument {
  throw new Error('not built yet: http');
}
