// Not built yet: app. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.13);
// the builder of the area writes the bodies.

import type { App, AppOptions } from "./types.ts";

export function openApp(root: string, options?: AppOptions): Promise<App> {
  throw new Error('not built yet: app');
}
