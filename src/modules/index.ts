// The public surface of modules: the exports docs/ARCHITECTURE.md, section 7.12, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { html, raw, escapeHtml, pathUrl } from "./html.ts";
export { createModuleRegistry } from "./registry.ts";
export { moduleApi } from "./api.ts";
export { KERNEL_MODULES } from "./kernel/index.ts";
