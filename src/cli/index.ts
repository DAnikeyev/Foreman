// The public surface of cli: the exports docs/ARCHITECTURE.md, section 7.11, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { COMMANDS } from "./commands.ts";
export { DIGEST_HOURS, digestOf, MOST_DIGEST, MOST_WAITING } from "./digest.ts";
export { runCli } from "./run.ts";
