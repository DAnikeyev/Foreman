// Not built yet: app. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.13);
// the builder of the area writes the bodies.

import type { App, ServeHandle, ServeOptions } from "./types.ts";

/** What `serve` runs (§6.21). It listens before anything is started: a port that is taken rejects it, and nothing is left running. A step that fails undoes what the steps before it started (§7.13). */
export function startServe(app: App, options?: ServeOptions): Promise<ServeHandle> {
  throw new Error('not built yet: app');
}
