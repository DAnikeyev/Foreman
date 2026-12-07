// The routine (§6.4.7): the timer that starts a run of the company's pipeline when the operator turns
// it on. It is a moment of the timers like another: the action runs inside the transaction that spent
// the moment, with the context the timers hand it, and what it throws fails the timer there.
import { pipelineNamed, loadPipelines } from "./config.ts";
import { runsIn } from "./rows.ts";
import { startRun } from "./runs.ts";
import type { Ctx } from "../core/index.ts";
import type { FireOutcome, TimerDefinition } from "../timers/index.ts";

/** §6.4.7. */
export function routineTimer(ctx: Ctx): TimerDefinition {
  return {
    id: "routine",
    title: "Routine",
    spec: { kind: "daily", time: "09:00" },
    fire: (given: Ctx): FireOutcome => {
      // Its pipeline is `routine.pipeline` of the company file, else the first of pipeline.json.
      const pipeline = pipelineNamed(loadPipelines(given), ctx.company.routine.pipeline ?? undefined).id;
      // A moment is skipped, never a second run of one pipeline: the one that waits or runs is named.
      const busy = runsIn(given.ledger, ["queued", "running"]).find((run) => run.pipeline === pipeline);
      if (busy !== undefined) return { skipped: `run ${busy.id} is ${busy.status}` };
      const run = startRun(given, { pipeline, origin: "timer" });
      return { note: `run ${run.id} queued` };
    },
  };
}
