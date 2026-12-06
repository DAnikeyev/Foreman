// What a company module is given (§6.15, D28): it has no import of Foreman at run time, so every
// means it has is handed to it here. Of the ledger it reads any table, and it writes the log alone
// (`addEvent`): its to-dos, its tasks and its parks go through the tools of a report handler (§6.9).
// No statement of its own is among these, so no module writes a row by hand (D66).

import { addEvent, ConfigError, iso, now, query, queryOne, Refusal, toRelative } from "../core/index.ts";
import { html, pathUrl, raw } from "./html.ts";
import type { ModuleApi } from "./types.ts";

/** What a company module is given (§6.15). */
export function moduleApi(): ModuleApi {
  // A new object each time: what one module does to what it was given does not reach another.
  return {
    html,
    raw,
    pathUrl,
    Refusal,
    ConfigError,
    addEvent,
    query,
    queryOne,
    now,
    iso,
    toRelative,
  };
}
