// Not built yet: http. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.10);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { HttpHandle, HttpOptions } from "./types.ts";

// Not built yet: http. The two values are the doc's own (section 7.10, the options of the server): a number has no body to throw. The function is not built yet: http.
export const DEFAULT_HTTP_LOOK_MS: number = 500;
export const DEFAULT_STREAM_PING_MS: number = 15000;

/** Listens on 127.0.0.1, and resolves when it does. Throws `port {n} is taken` when the port is taken; then nothing of the server remains, and no handle keeps a process alive. */
export function createHttp(ctx: Ctx, options: HttpOptions): Promise<HttpHandle> {
  throw new Error('not built yet: http');
}
