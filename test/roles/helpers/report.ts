// What the tests of a report share: the to-dos a report opened, and the way a refused report is checked.
import assert from "node:assert/strict";
import { Refusal } from "../../../src/core/index.ts";
import type { Job, Queue } from "../../../src/jobs/index.ts";

/** The to-dos of the queue, as whole jobs. */
export function todos(queue: Queue): Job[] {
  return queue.list({ kind: "todo" }).map((one) => queue.get(one.id) as Job);
}

/**
 * What a report's acceptance must refuse with: a Refusal of this status whose message is `message`,
 * or matches it. Nothing else counts: not another class, and not a promise that resolves.
 */
export async function refusedReport(make: () => Promise<unknown>, status: 400 | 403 | 404 | 409, message: string | RegExp): Promise<void> {
  await assert.rejects(make, (error: unknown) => {
    assert.ok(error instanceof Refusal, `a Refusal, and not ${String(error)}`);
    assert.equal(error.status, status);
    if (typeof message === "string") assert.equal(error.message, message);
    else assert.match(error.message, message);
    return true;
  });
}
