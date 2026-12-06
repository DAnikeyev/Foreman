// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { EventInput, EventRow, Ledger } from "./types.ts";

/** Writes one event, in the caller's transaction or alone. Returns its id. */
export function addEvent(ledger: Ledger, event: EventInput): number {
  throw new Error('not built yet: foundation');
}

export function getEvent(ledger: Ledger, id: number): EventRow | undefined {
  throw new Error('not built yet: foundation');
}

/** The newest first. `limit` is 200 unless given, and 500 at the most. */
export function recentEvents(ledger: Ledger, limit?: number): EventRow[] {
  throw new Error('not built yet: foundation');
}

/** The events older than `beforeId`, newest first. */
export function eventsBefore(ledger: Ledger, beforeId: number, limit?: number): EventRow[] {
  throw new Error('not built yet: foundation');
}

/** The events newer than `afterId`, oldest first; 500 at the most. */
export function eventsAfter(ledger: Ledger, afterId: number, limit?: number): EventRow[] {
  throw new Error('not built yet: foundation');
}

/** The event kinds of §6.24. */
// Not built yet: foundation: any read throws, as a function that is not built does.
export const EVENT_KINDS: readonly string[] = new Proxy([] as string[], {
  get(): never {
    throw new Error('not built yet: foundation');
  },
});
