// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { Ctx, Ledger, Settings, SettingsSection } from "./types.ts";

/** The settings in force: every section over its defaults. The stored fields are checked as at a write; no `validate` of a section is run (§6.23). Throws ConfigError for a stored value that is wrong. */
export function readSettings(ledger: Ledger, sections: SettingsSection[]): Settings {
  throw new Error('not built yet: foundation');
}

/** Changes fields of one section; the others stay. The fields are checked, then the section's `validate` is run, before anything is written. One transaction and one event (`settings.changed`). Throws ConfigError, and Refusal (404) for a section nobody defined. */
export function changeSettings(ctx: Ctx, sections: SettingsSection[], sectionId: string, patch: Record<string, unknown>): Settings {
  throw new Error('not built yet: foundation');
}
