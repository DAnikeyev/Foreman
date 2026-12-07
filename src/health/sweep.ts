// The sweep of the server (§6.20). Every so often it ends the leases that ran out, so that a lease
// never runs out unnoticed while the server runs; and it opens one to-do for a job that waits for a
// worker that does not come. The to-do is made once for a job, for ever (D42): its key is in the ledger,
// so a restart, a second sweep, and a to-do the operator closed change nothing.
import type { Ctx } from "../core/index.ts";
import type { Job, Queue } from "../jobs/index.ts";
import { nobodyCame, workerCommand } from "./findings.ts";
import { visitors } from "./reads.ts";
import type { HealthSweep } from "./types.ts";

/** How often the server sweeps, unless it is told otherwise (§6.20). */
const DEFAULT_SWEEP_MS = 30_000;

export function createHealthSweep(ctx: Ctx, queue: Queue, options: { idleMinutes: () => number }): HealthSweep {
  function sweep(): Job | undefined {
    // 1. What ran out is ended first (§6.2.7), before anything looks at who waits.
    queue.expire();
    // 2. The job that has waited longest, as the queue itself picks it. With no such job the setting is not even read.
    const job = queue.oldestReady();
    if (job === undefined) return undefined;
    const nobody = nobodyCame(job, visitors(ctx.ledger).lastVisitAt, options.idleMinutes(), ctx.clock());
    if (nobody === null) return undefined;
    // With the to-do of that job there already, `openTodo` gives it back as it is, new or long closed, and writes nothing.
    return queue.openTodo({
      title: `No worker has come for ${nobody.id} (${nobody.title}) for ${nobody.minutes} min`,
      note: `Start a worker: ${workerCommand(ctx)}`,
      origin: "health",
      parentId: nobody.id,
      onceKey: `nobody-came:${nobody.id}`,
    });
  }

  function start(intervalMs?: number): () => void {
    const every = typeof intervalMs === "number" && Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : DEFAULT_SWEEP_MS;
    let handle: NodeJS.Timeout | undefined;
    let stopped = false;
    /** One sweep. One that throws is said and goes on: what it left is done by the next, and a sweep that had stopped would leave every lease to run out unnoticed. */
    const look = (): void => {
      try {
        sweep();
      } catch (error) {
        console.error(`health: a sweep failed (${error instanceof Error ? error.message : String(error)}): the next sweep looks again`);
      }
      if (stopped) return;
      handle = setTimeout(look, every);
      // The sweeps never hold a process up by themselves: a process ends when its server has.
      handle.unref();
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(handle);
    };
  }

  return { sweep, start };
}
