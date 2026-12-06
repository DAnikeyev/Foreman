// Not built yet: jobs. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.3);
// the builder of the area writes the bodies.

import type { FieldDef, SettingsSection } from "../core/index.ts";
import type { QueueLimits, ValidatorRegistry } from "./types.ts";

// Not built yet: jobs: any read of a field throws, as a function that is not built does.
export const DEFAULT_QUEUE_LIMITS: QueueLimits = {
  get attempts(): number {
    throw new Error('not built yet: jobs');
  },
  get leaseMinutes(): number {
    throw new Error('not built yet: jobs');
  },
  get backoffMinutes(): number[] {
    throw new Error('not built yet: jobs');
  },
};

/** The section "queue" of §6.23. */
// Not built yet: jobs: any read of a field throws, as a function that is not built does.
export const QUEUE_SETTINGS: SettingsSection = {
  get id(): string {
    throw new Error('not built yet: jobs');
  },
  get title(): string {
    throw new Error('not built yet: jobs');
  },
  get fields(): FieldDef[] {
    throw new Error('not built yet: jobs');
  },
};

/** The backoff of §6.2.6: the n-th failed attempt waits for the n-th number. */
export function backoffMinutes(limits: QueueLimits, attempts: number): number {
  throw new Error('not built yet: jobs');
}

export function createValidatorRegistry(): ValidatorRegistry {
  throw new Error('not built yet: jobs');
}
