// Not built yet: roles. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.5);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Job } from "../jobs/index.ts";
import type { BuiltPrompt, Role, TickSpec } from "./types.ts";

/** Fills `<day>`, `<job>` and `<role>` in a path; `at` is when the job was queued. */
export function reportPath(roleId: string, path: string, at: number, jobId: string): string {
  throw new Error('not built yet: roles');
}

/** §6.6.5: the newest done task of the role whose report is still there. */
export function previousReport(ctx: Ctx, roleId: string): string | null {
  throw new Error('not built yet: roles');
}

/** Whether a task's text has the word "apply", as a whole word, in any case. */
export function hasAuthority(taskLines: string[]): boolean {
  throw new Error('not built yet: roles');
}

/** §6.6. Throws Refusal (400) for a part over its cap, and ConfigError for a charter that is not there. */
export function buildTaskPrompt(ctx: Ctx, role: Role, job: { id: string; title: string; lines: string[]; parent: Job | null }): BuiltPrompt {
  throw new Error('not built yet: roles');
}

export function buildTickPrompt(ctx: Ctx, role: Role, tick: TickSpec, ids: { runId: string; jobId: string }): BuiltPrompt {
  throw new Error('not built yet: roles');
}
