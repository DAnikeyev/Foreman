// The public surface of app: the exports docs/ARCHITECTURE.md, section 7.13, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { openApp } from "./app.ts";
export { startServe } from "./serve.ts";
export { launcherStart, launcherStop, launcherProbe } from "./launcher.ts";
