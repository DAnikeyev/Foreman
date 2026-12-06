// Not built yet: transports. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.7);
// the builder of the area writes the bodies.

import type { HeadlessConfig, TransportDefinition } from "./types.ts";

// Not built yet: transports. The two values are the doc's own (section 7.7, the options of a transport): a number has no body to throw. The function is not built yet: transports.
export const DEFAULT_TRANSPORT_LOOK_MS: number = 1000;
export const DEFAULT_LEASE_MARGIN_MS: number = 10000;

export function createHeadlessTransport(config: HeadlessConfig): TransportDefinition {
  throw new Error('not built yet: transports');
}
