// Not built yet: http. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.10);
// the builder of the area writes the bodies.

import type { RouteDef } from "./types.ts";

/** The kernel's routes (§6.16), as data. */
// Not built yet: http: any read throws, as a function that is not built does.
export const ROUTES: RouteDef[] = new Proxy([] as RouteDef[], {
  get(): never {
    throw new Error('not built yet: http');
  },
});
