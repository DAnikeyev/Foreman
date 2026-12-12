// The public surface of roles: the exports docs/ARCHITECTURE.md, section 7.5, lists, in its order.
// Nothing is declared here: every name comes from one of the area's files.
export type * from "./types.ts";

export { createRoles, roleViews } from "./config.ts";
export { servingTransport, transportsInUse, rolesServed } from "./transport.ts";
export type { NamesTransport } from "./transport.ts";
export { reportPath, previousReport, hasAuthority, buildTaskPrompt, buildTickPrompt } from "./prompt.ts";
export { createTask } from "./tasks.ts";
export { createReportHandlers, reportProtocol } from "./report.ts";
export { roleTimers } from "./tasks.ts";
