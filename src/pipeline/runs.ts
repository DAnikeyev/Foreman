// Not built yet: pipeline. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.6);
// the builder of the area writes the bodies.

import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { Run, RunOrigin, RunView, Stage } from "./types.ts";

/** R1. One transaction. Throws ConfigError, and Refusal (400, 404). */
export function startRun(ctx: Ctx, input: { pipeline?: string; origin: RunOrigin }): Run {
  throw new Error('not built yet: pipeline');
}

/** R8, with `cancelRunJobs`. One transaction. Throws Refusal (404, 409). */
export function cancelRun(ctx: Ctx, queue: Queue, id: string): Run {
  throw new Error('not built yet: pipeline');
}

/** R6. One transaction. Throws Refusal (404, 409). */
export function continueRun(ctx: Ctx, queue: Queue, id: string): Run {
  throw new Error('not built yet: pipeline');
}

/** R7. One transaction. Throws Refusal (404, 409). */
export function rejectRun(ctx: Ctx, queue: Queue, id: string, note?: string): Run {
  throw new Error('not built yet: pipeline');
}

/** R9. One transaction. Throws Refusal (404, 409). */
export function retryRun(ctx: Ctx, id: string): Run {
  throw new Error('not built yet: pipeline');
}

export function getRun(ctx: Ctx, id: string): Run | undefined {
  throw new Error('not built yet: pipeline');
}

/** Newest first; 50 unless given. */
export function listRuns(ctx: Ctx, limit?: number): Run[] {
  throw new Error('not built yet: pipeline');
}

export function stagesOf(ctx: Ctx, runId: string): Stage[] {
  throw new Error('not built yet: pipeline');
}

export function runView(ctx: Ctx, run: Run): RunView {
  throw new Error('not built yet: pipeline');
}

/** Newest first; 50 unless given. */
export function runViews(ctx: Ctx, limit?: number): RunView[] {
  throw new Error('not built yet: pipeline');
}

/** Every line of a stage's tail. Throws Refusal (404). */
export function stageLog(ctx: Ctx, runId: string, stage: string): string[] {
  throw new Error('not built yet: pipeline');
}
