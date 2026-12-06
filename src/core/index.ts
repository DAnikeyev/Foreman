// The public surface of foundation: the exports docs/ARCHITECTURE.md, section 7.1, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { ForemanError, ConfigError, Refusal } from "./errors.ts";
export { iso, now, systemClock } from "./clock.ts";
export { openLedger, tx, query, queryOne, execute } from "./ledger.ts";
export { nextId } from "./ids.ts";
export { addEvent, getEvent, recentEvents, eventsBefore, eventsAfter } from "./events.ts";
export { readSettings, changeSettings } from "./settings.ts";
export { companyPaths, isPlainRelative, inside, toRelative, samePath } from "./paths.ts";
export { readJsonFile, isRecord, loadCompany, fillCommand, NAME, VERSION } from "./config.ts";
export { MIGRATIONS } from "./migrations.ts";
export { EVENT_KINDS } from "./events.ts";
export { openCtx, closeCtx } from "./ctx.ts";
