// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Migration } from "./types.ts";

/** The migrations, version 1 first (§6.1). */
// Not built yet: foundation: any read throws, as a function that is not built does.
export const MIGRATIONS: readonly Migration[] = new Proxy([] as Migration[], {
  get(): never {
    throw new Error('not built yet: foundation');
  },
});
