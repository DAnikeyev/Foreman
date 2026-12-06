// Firing one timer. The action runs under a savepoint, inside the transaction that spent the moment:
// a crash leaves either both or neither, and an action that throws leaves nothing of what it wrote.
import { ForemanError, addEvent, execute, tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { ERRORED } from "./rows.ts";
import { nextAt, shown } from "./spec.ts";
import type { FireOutcome, FireResult, TimerAction, TimerSpec } from "./types.ts";

/** The most a note or an error keeps, in characters: a message is read, and an error of the disk can be long. */
const MOST_TEXT = 500;

export function cut(text: string): string {
  return text.length <= MOST_TEXT ? text : `${text.slice(0, MOST_TEXT - 1)}…`;
}

/** What an error says, as the timer keeps it. */
export function said(error: unknown): string {
  return cut(error instanceof Error ? error.message : String(error));
}

/**
 * The moment after one that was due (§6.4.4). It counts from the due moment while that next moment
 * is still ahead, so a look that comes late does not make an interval drift; and from now once more
 * than one moment was missed, so a downtime is caught up in one firing and never in a burst.
 */
export function following(spec: TimerSpec, dueMs: number, nowMs: number): number | null {
  const onTime = nextAt(spec, dueMs);
  return onTime !== null && onTime > nowMs ? onTime : nextAt(spec, nowMs);
}

/**
 * What the action returned, checked. Anything but a note, or a reason why nothing was done, fails
 * the timer: that is thrown inside the savepoint, so what a wrong action wrote is not kept.
 */
function outcomeOf(returned: unknown): FireOutcome {
  if (typeof returned === "object" && returned !== null) {
    const { note, skipped } = returned as { note?: unknown; skipped?: unknown };
    if (typeof note === "string" && note.trim() !== "" && skipped === undefined) return { note: cut(note) };
    if (typeof skipped === "string" && skipped.trim() !== "" && note === undefined) return { skipped: cut(skipped) };
  }
  throw new ForemanError("timer.action", `the action returned ${shown(returned)}, and not { note } or { skipped }`);
}

/**
 * Calls the action under a savepoint and writes the event of what came of it: `timer.fired` with its
 * note, `timer.skipped` with its reason, or `timer.failed`. It throws for nothing the action did: one
 * that threw leaves its message on the timer as `lastError`, and nothing of what it wrote.
 */
export function act(ctx: Ctx, id: string, action: TimerAction, at: string, hand: string): FireResult {
  const { ledger } = ctx;
  let result: FireResult;
  try {
    result = tx(ledger, () => outcomeOf(action(ctx)));
  } catch (error) {
    result = { error: said(error) };
  }
  if ("error" in result) {
    execute(ledger, ERRORED, [result.error, at, id]);
    addEvent(ledger, { at, kind: "timer.failed", message: `${id} failed: ${result.error}`, data: { timer: id } });
    return result;
  }
  if ("skipped" in result) {
    addEvent(ledger, { at, kind: "timer.skipped", message: `${id} fired: nothing done: ${result.skipped}${hand}`, data: { timer: id } });
  } else {
    addEvent(ledger, { at, kind: "timer.fired", message: `${id} fired: ${result.note}${hand}`, data: { timer: id } });
  }
  return result;
}
