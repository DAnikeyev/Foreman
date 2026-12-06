// Not built yet: transports. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.7);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";

// Not built yet: transports. The text of section 6.14 is the builder's to write: the stub carries none of it.
/** The text of §6.14, for a company without the file. */
export const DEFAULT_AUTOMATION_PROMPT: string = "";

/** Throws ConfigError. */
export function automationPrompt(ctx: Ctx, worker?: string): string {
  throw new Error('not built yet: transports');
}
