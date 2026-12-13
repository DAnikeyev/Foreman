// The public surface of usage: the exports docs/ARCHITECTURE.md, section 7.9, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { MOST_HOURS, usageRows, usageSummary } from "./usage.ts";
