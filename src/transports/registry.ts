// Not built yet: transports. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.7);
// the builder of the area writes the bodies.

import type { FieldDef, SettingsSection } from "../core/index.ts";
import type { TransportDefinition, TransportRegistry } from "./types.ts";

/** The section "transport" of §6.23; its `validate` refuses an id that `isRegistered` does not know, at a write alone. */
export function transportSettings(isRegistered: (id: string) => boolean): SettingsSection {
  throw new Error('not built yet: transports');
}

/** The section "worker" of §6.23. */
// Not built yet: transports: any read of a field throws, as a function that is not built does.
export const WORKER_SETTINGS: SettingsSection = {
  get id(): string {
    throw new Error('not built yet: transports');
  },
  get title(): string {
    throw new Error('not built yet: transports');
  },
  get fields(): FieldDef[] {
    throw new Error('not built yet: transports');
  },
};

export function createTransportRegistry(): TransportRegistry {
  throw new Error('not built yet: transports');
}

export function createBridgeTransport(): TransportDefinition {
  throw new Error('not built yet: transports');
}
