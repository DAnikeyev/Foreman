// Not built yet: health. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.8);
// the builder of the area writes the bodies.

import type { Severity } from "./types.ts";

/** Every code of §6.20, in its order. */
// Not built yet: health: any read throws, as a function that is not built does.
export const HEALTH_CODES: { code: string; severity: Severity; doctorOnly: boolean }[] = new Proxy([] as { code: string; severity: Severity; doctorOnly: boolean }[], {
  get(): never {
    throw new Error('not built yet: health');
  },
});
