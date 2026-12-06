// Not built yet: timers. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.4);
// the builder of the area writes the bodies.

import type { TimerSpec } from "./types.ts";

export function describeSpec(spec: TimerSpec): string {
  throw new Error('not built yet: timers');
}

export function readSpec(value: unknown, where: string): TimerSpec {
  throw new Error('not built yet: timers');
}

export function nextAt(spec: TimerSpec, after: number): number | null {
  throw new Error('not built yet: timers');
}
