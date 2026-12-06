// The hooks (§6.3.12): called by the engine at the end of a look, from the event log, after the ledger
// write. A hook never changes what happens to a run. One that throws is caught, and what it says
// becomes an event of its own, `hook.failed`; the run goes on as if the hook had not been there.
//
// A hook is given the run, and the stage, as they stand when it is called, with one thing from the
// event itself: the status. A look makes more than one change before its hooks are called (a gate
// starts and waits in one transaction), and the hook of a start is told of a start.
import { addEvent, eventsAfter, iso, tx } from "../core/index.ts";
import type { Ctx, EventRow } from "../core/index.ts";
import { newestEventId, runById, said, stageById } from "./rows.ts";
import type { HookContext, OwnedHooks, RunStatus, StageHookContext, StageStatus } from "./types.ts";

/** The hook an event calls, and the status its transition gives. An event of another kind calls none: R1, R5, R6, R9 and R10 have no hook (§6.3.12). */
type Moment =
  | { readonly of: "run"; readonly name: "runStarted" | "runEnded"; readonly status: RunStatus }
  | { readonly of: "stage"; readonly name: "stageStarted" | "stageEnded"; readonly status: StageStatus };

const MOMENTS: Readonly<Record<string, Moment>> = {
  "run.started": { of: "run", name: "runStarted", status: "running" },
  "run.done": { of: "run", name: "runEnded", status: "done" },
  "run.failed": { of: "run", name: "runEnded", status: "failed" },
  "run.rejected": { of: "run", name: "runEnded", status: "rejected" },
  "run.cancelled": { of: "run", name: "runEnded", status: "cancelled" },
  "run.stage.started": { of: "stage", name: "stageStarted", status: "running" },
  "run.stage.done": { of: "stage", name: "stageEnded", status: "done" },
  "run.stage.waiting": { of: "stage", name: "stageEnded", status: "waiting" },
  "run.stage.failed": { of: "stage", name: "stageEnded", status: "failed" },
  "run.stage.rejected": { of: "stage", name: "stageEnded", status: "rejected" },
  "run.stage.cancelled": { of: "stage", name: "stageEnded", status: "cancelled" },
};
/** A page of the log, as the engine reads it behind itself: 500, the most `eventsAfter` gives. */
const PAGE = 500;

/** The stage an event names, when it names one. */
function stageOf(event: EventRow): string | undefined {
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null) return undefined;
  const stage = (data as { stage?: unknown }).stage;
  return typeof stage === "string" ? stage : undefined;
}

/** Writes what a hook that threw said (§6.3.12). An event of the log and not a change of a run: nobody is told of it. */
function writeFailure(ctx: Ctx, owner: string, name: string, error: unknown, event: EventRow): void {
  const runId = event.runId;
  const stage = stageOf(event);
  tx(ctx.ledger, () => {
    addEvent(ctx.ledger, {
      at: iso(ctx.clock()),
      kind: "hook.failed",
      message: `hook ${owner}.${name}: ${said(error)}`,
      runId,
      data: runId === null ? undefined : stage === undefined ? { run: runId } : { run: runId, stage },
    });
  });
}

/** Says in the log what a hook came to. What was called stays called: it is not called again for a line that could not be written. */
async function guarded(ctx: Ctx, owner: string, name: string, event: EventRow, call: () => Promise<void> | void, log: (line: string) => void): Promise<void> {
  try {
    await call();
  } catch (error) {
    // The hook failed, not the run: it is said in the log, and the next hook is called all the same.
    try {
      writeFailure(ctx, owner, name, error, event);
    } catch (failure) {
      log(`the failure of the hook ${owner}.${name} could not be written: ${said(failure)}`);
    }
  }
}

/** The run an event speaks of, read now: undefined when the log says it is gone. */
function runOf(ctx: Ctx, event: EventRow): HookContext["run"] | undefined {
  return event.runId === null ? undefined : runById(ctx.ledger, event.runId);
}

/** Calls the hooks of one event: every registered list, in the order of registration, each awaited before the next. */
async function hookEvent(ctx: Ctx, owners: readonly OwnedHooks[], event: EventRow, log: (line: string) => void): Promise<void> {
  const moment = MOMENTS[event.kind];
  if (moment === undefined) return;
  for (const { owner, hooks } of owners) {
    // Read before each call, and not once for all: what a hook before it wrote is seen by the next.
    const run = runOf(ctx, event);
    if (moment.of === "run") {
      const hook = moment.name === "runStarted" ? hooks.runStarted : hooks.runEnded;
      if (hook === undefined) continue;
      if (run === undefined) {
        log(`the hook ${owner}.${moment.name} was not called: the run of the event ${event.id} is not in the ledger any more`);
        continue;
      }
      // The status is the one the event announces; the rest of the run is read now.
      const context: HookContext = { ctx, run: { ...run, status: moment.status } };
      await guarded(ctx, owner, moment.name, event, () => hook(context), log);
      continue;
    }
    const hook = moment.name === "stageStarted" ? hooks.stageStarted : hooks.stageEnded;
    if (hook === undefined) continue;
    const stageName = stageOf(event);
    const stage = run === undefined || stageName === undefined ? undefined : stageById(ctx.ledger, run.id, stageName);
    if (run === undefined || stage === undefined) {
      log(`the hook ${owner}.${moment.name} was not called: what the event ${event.id} speaks of is not in the ledger any more`);
      continue;
    }
    const context: StageHookContext = { ctx, run, stage: { ...stage, status: moment.status } };
    await guarded(ctx, owner, moment.name, event, () => hook(context), log);
  }
}

/**
 * Calls the hooks of every event after `after`, in pages, the oldest first, until a page holds fewer
 * than a page (§6.3.12). Gives the newest event that was read, to start after next time. Nothing read
 * is read again: when the log itself is out of reach nothing was called, and it is all looked at again.
 */
export async function runHooks(ctx: Ctx, owners: readonly OwnedHooks[], after: number, log: (line: string) => void): Promise<number> {
  if (owners.length === 0) return newestEventId(ctx.ledger);
  let cursor = after;
  for (;;) {
    const page = eventsAfter(ctx.ledger, cursor);
    for (const event of page) await hookEvent(ctx, owners, event, log);
    if (page.length > 0) cursor = page[page.length - 1].id;
    if (page.length < PAGE) return cursor;
  }
}
