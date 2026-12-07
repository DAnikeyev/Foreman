// The numbers of ids. A run id is `{ids.run}{n}` and a job id `{ids.job}{n}`: the prefix is the
// company's, and the number is kept in the ledger, so that two processes never give one number twice.
import { ForemanError } from "./errors.ts";
import { queryOne, tx } from "./ledger.ts";
import type { Ctx } from "./types.ts";

const KEPT = "SELECT value FROM counters WHERE name = ?";
const NEXT = "INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value";

/** The next id of a kind: the company's prefix and one more than the last number. One transaction. */
export function nextId(ctx: Ctx, kind: "run" | "job"): string {
  // The transaction holds the write lock from its first statement: a second process waits for the
  // first, and then reads the number the first wrote. Inside a change that is undone, the number
  // is undone with it, and no id is ever given to a row that is not there.
  return tx(ctx.ledger, () => {
    // The counter is read before it is added to: SQLite counts a text that was put there by hand as
    // zero, and the next id would be one that was given before.
    const kept = queryOne(ctx.ledger, KEPT, [kind])?.value;
    if (kept !== undefined && (typeof kept !== "number" || !Number.isInteger(kept) || kept < 0)) {
      throw new ForemanError(
        "id.counter",
        `the counter of the ${kind} ids in the ledger holds ${String(kept)}, and it must be a whole number from 0 up: set the row "${kind}" of the table counters to the last number that was given`,
      );
    }
    return `${ctx.company.ids[kind]}${String(queryOne(ctx.ledger, NEXT, [kind])?.value)}`;
  });
}
