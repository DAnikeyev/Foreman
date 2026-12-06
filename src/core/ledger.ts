// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Ledger, Param, Row } from "./types.ts";

/** Opens or creates a ledger, sets its pragmas and applies, in one `BEGIN IMMEDIATE` transaction, the migrations that are missing. Throws ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openLedger(file: string, options?: { busyTimeoutMs?: number }): Ledger {
  throw new Error('not built yet: foundation');
}

/** Runs a change, all of it or none of it. Alone, it is one transaction: when the change throws, all of it is undone. Inside an open transaction it runs the change under a savepoint: released when the change returns, rolled back to when the change throws, so an inner failure undoes the inner change alone. A change that returns a promise throws. */
export function tx<T>(ledger: Ledger, change: () => T): T {
  throw new Error('not built yet: foundation');
}

export function query(ledger: Ledger, sql: string, params?: Param[]): Row[] {
  throw new Error('not built yet: foundation');
}

export function queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined {
  throw new Error('not built yet: foundation');
}

/** Runs one statement and returns how many rows changed. A boolean parameter throws ForemanError ("ledger.boolean"). */
export function execute(ledger: Ledger, sql: string, params?: Param[]): number {
  throw new Error('not built yet: foundation');
}
