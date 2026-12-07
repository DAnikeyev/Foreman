// What the tests of a pass share: where a run stands, and how long a test waits for it to move.
import { getRun, query, recentEvents, stagesOf } from "../../../src/index.ts";
import type { Ctx, Stage } from "../../../src/index.ts";
import { until } from "../../core/helpers/world.ts";
import { PATIENCE } from "./rig.ts";

/** The stages of a run, in their order. */
export function stages(ctx: Ctx, id: string): Stage[] {
  return stagesOf(ctx, id);
}

/** The name and the status of each stage of a run, in their order: how a test says where the run stands. */
export const standing = (ctx: Ctx, id: string): string[][] => stages(ctx, id).map((stage) => [stage.name, stage.status]);

/** How the pass stands at the gate: the two ticks done, in their order, and the operator's stage waiting. */
export const AT_THE_GATE: readonly (readonly string[])[] = [
  ["draft", "done"],
  ["review", "done"],
  ["release", "waiting"],
];

/** How the pass stands when it is done. */
export const DONE: readonly (readonly string[])[] = [
  ["draft", "done"],
  ["review", "done"],
  ["release", "done"],
];

/** The tick of a `job` stage, or the to-do of an `operator` stage; null when the stage made none yet. */
export function jobOfStage(ctx: Ctx, id: string, name: string): string | null {
  return stages(ctx, id).find((stage) => stage.name === name)?.jobId ?? null;
}

/** Waits until the stage `name` of the run is begun and has made its tick, and gives the id of the tick. */
export async function waitTick(ctx: Ctx, id: string, name: string): Promise<string> {
  await until(() => jobOfStage(ctx, id, name) !== null && stages(ctx, id).find((stage) => stage.name === name)?.status === "running", `stage ${name} of run ${id} to begin with its tick`, PATIENCE);
  return jobOfStage(ctx, id, name) as string;
}

/** Waits until the run has the status `status`. */
export async function waitRun(ctx: Ctx, id: string, status: string): Promise<void> {
  await until(() => getRun(ctx, id)?.status === status, `run ${id} to be ${status}`, PATIENCE);
}

/** The kinds of the events of the log, oldest first: what happened, in the order it happened. `keep` leaves out what a test does not look at. */
export function kinds(ctx: Ctx, keep: (kind: string) => boolean = () => true): string[] {
  return recentEvents(ctx.ledger, 200)
    .map((one) => one.kind)
    .reverse()
    .filter(keep);
}

/** What happened to one job, oldest first: the kind and the message of each of its lines in the log (section 6.24). */
export function story(ctx: Ctx, id: string): string[][] {
  return query(ctx.ledger, "SELECT kind, message FROM events WHERE jobId = ? ORDER BY id", [id]).map((row) => [String(row.kind), String(row.message)]);
}

/** Only what the run and its jobs did: the events of the app itself are left out. */
export const ofTheRun = (kind: string): boolean => kind.startsWith("run.") || kind.startsWith("job.");

/** One tick of a run, as its row says: what a test reads when no app is open in its process. */
export interface TickRow {
  id: string;
  stage: string;
  status: string;
  attempts: number;
  leasedBy: string | null;
  error: string | null;
}

/** The ticks of a run, the oldest first, read from the ledger. */
export function tickRows(ctx: Ctx, id: string): TickRow[] {
  return query(ctx.ledger, "SELECT id, stage, status, attempts, leasedBy, error FROM jobs WHERE runId = ? AND kind = 'tick' ORDER BY createdAt, rowid", [id]).map(
    (row) =>
      ({
        id: String(row.id),
        stage: String(row.stage),
        status: String(row.status),
        attempts: Number(row.attempts),
        leasedBy: typeof row.leasedBy === "string" ? row.leasedBy : null,
        error: typeof row.error === "string" ? row.error : null,
      }) as TickRow,
  );
}
