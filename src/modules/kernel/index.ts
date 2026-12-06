// Not built yet: modules. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.12);
// the builder of the area writes the bodies.

import type { Module } from "../types.ts";

/** The kernel's own modules, in the order below. */
// Not built yet: modules: any read throws, as a function that is not built does.
export const KERNEL_MODULES: Module[] = new Proxy([] as Module[], {
  get(): never {
    throw new Error('not built yet: modules');
  },
});
