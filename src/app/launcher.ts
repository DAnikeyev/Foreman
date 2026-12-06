// Not built yet: app. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.13);
// the builder of the area writes the bodies.

import type { LaunchResult } from "../cli/index.ts";
import type { LaunchOptions } from "./types.ts";

export function launcherStart(options: LaunchOptions & { quiet: boolean }): Promise<LaunchResult> {
  throw new Error('not built yet: app');
}

export function launcherStop(options: LaunchOptions): Promise<LaunchResult> {
  throw new Error('not built yet: app');
}

/** What a probe of the port gave (§6.21): the port asked, or null when there was none to ask, and the JSON that answered `/api/health`, or null when nothing did. What the doctor and `status` use. */
export function launcherProbe(options: LaunchOptions): Promise<{ port: number | null; answer: unknown }> {
  throw new Error('not built yet: app');
}
