import { ForemanError } from "./errors.ts";
import type { Clock, Ctx } from "./types.ts";

/** The furthest moment a date reaches: half a day more than 100,000 years either way. */
const FURTHEST_MS = 8_640_000_000_000_000;

/** A moment as text: UTC, YYYY-MM-DDTHH:MM:SS.sssZ. */
export function iso(ms: number): string {
  // Every moment is kept as text, and rows are ordered by it. A moment that is no number
  // would reach the ledger as "Invalid Date", and nothing there would say where it came from.
  if (typeof ms !== "number" || !Number.isFinite(ms) || Math.abs(ms) > FURTHEST_MS) {
    throw new ForemanError("time.invalid", `${String(ms)} is not a moment: give milliseconds since the epoch`);
  }
  return new Date(ms).toISOString();
}

/** `iso(ctx.clock())`. */
export function now(ctx: Ctx): string {
  return iso(ctx.clock());
}

/** The clock of the machine: what `openCtx` takes when none is given. */
export function systemClock(): Clock {
  // The one place the kernel reads the time of the machine: every other decision about
  // time goes through a clock that was given, so that a test moves it and never waits.
  return () => Date.now();
}
