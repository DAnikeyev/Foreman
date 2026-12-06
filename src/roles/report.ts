// Not built yet: roles. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.5);
// the builder of the area writes the bodies.

import type { AcceptStep, Queue } from "../jobs/index.ts";
import type { ReportHandlerRegistry } from "./types.ts";

export function createReportHandlers(): ReportHandlerRegistry {
  throw new Error('not built yet: roles');
}

/** The accept step of the report protocol (§6.7): the to-dos of the lines, then the section handlers, whose tools go through the queue (§6.9). */
export function reportProtocol(handlers: ReportHandlerRegistry, queue: Queue): AcceptStep {
  throw new Error('not built yet: roles');
}
