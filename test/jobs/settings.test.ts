// What the queue is told instead of deciding: its section of the settings (§6.23) over the defaults, the
// backoff of §6.2.6, and the registry of the validators (§6.8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, readSettings } from "../../src/core/index.ts";
import type { Settings } from "../../src/core/index.ts";
import { backoffMinutes, createValidatorRegistry, DEFAULT_QUEUE_LIMITS, QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import type { QueueLimits } from "../../src/jobs/index.ts";
import { configError } from "../core/helpers/check.ts";
import { makeWorld } from "../core/helpers/world.ts";

/** The section `queue` of what the settings give. The ledger keeps no types, so a test puts them back. */
function queueOf(settings: Settings): QueueLimits {
  return settings.queue as unknown as QueueLimits;
}

const WIDE: QueueLimits = { attempts: 20, leaseMinutes: 1440, backoffMinutes: [0, 1440], batchMax: 100 };

test("the section queue has the four fields of §6.23 with their ranges, and a ledger that says nothing gives DEFAULT_QUEUE_LIMITS", (t) => {
  assert.deepEqual(DEFAULT_QUEUE_LIMITS, { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60], batchMax: 4 });
  assert.deepEqual([QUEUE_SETTINGS.id, QUEUE_SETTINGS.title], ["queue", "Queue"]);
  assert.deepEqual(
    QUEUE_SETTINGS.fields.map((field) => [field.key, field.type, field.min, field.max, field.minItems, field.maxItems, field.default]),
    [
      ["attempts", "integer", 1, 20, undefined, undefined, 3],
      ["leaseMinutes", "integer", 1, 1440, undefined, undefined, 30],
      ["backoffMinutes", "integer[]", 0, 1440, 1, 10, [1, 5, 15, 60]],
      ["batchMax", "integer", 1, 100, undefined, undefined, 4],
    ],
  );
  // What the settings card shows: a name for each field, and what it is about.
  for (const field of QUEUE_SETTINGS.fields) {
    assert.match(field.label, /\S/);
    assert.match(field.about ?? "", /\S/);
  }

  const world = makeWorld();
  t.after(() => world.close());
  const read = (): QueueLimits => queueOf(readSettings(world.ctx.ledger, [QUEUE_SETTINGS]));
  const change = (patch: Record<string, unknown>): QueueLimits => queueOf(changeSettings(world.ctx, [QUEUE_SETTINGS], "queue", patch));
  assert.deepEqual(read(), DEFAULT_QUEUE_LIMITS);
  assert.deepEqual(change({ attempts: 20, leaseMinutes: 1440, backoffMinutes: [0, 1440], batchMax: 100 }), WIDE, "the ends of the ranges are allowed");
  // A field of a list comes as a text too, as the one input of a form gives it (§6.23).
  assert.deepEqual(change({ backoffMinutes: "2, 10" }), { ...WIDE, backoffMinutes: [2, 10] });
  // An empty text came from an empty form: it is left out, so it changes nothing.
  assert.deepEqual(change({ backoffMinutes: "" }), { ...WIDE, backoffMinutes: [2, 10] });

  const kept: QueueLimits = { ...WIDE, backoffMinutes: [2, 10] };
  const wrong: [patch: Record<string, unknown>, message: RegExp][] = [
    [{ attempts: 0 }, /settings queue\.attempts: must be a whole number from 1 to 20 \(got 0\)/],
    [{ attempts: 21 }, /settings queue\.attempts: must be a whole number from 1 to 20 \(got 21\)/],
    [{ attempts: 2.5 }, /settings queue\.attempts: must be a whole number from 1 to 20 \(got 2\.5\)/],
    [{ leaseMinutes: 0 }, /settings queue\.leaseMinutes: must be a whole number from 1 to 1440 \(got 0\)/],
    [{ leaseMinutes: 1441 }, /settings queue\.leaseMinutes: must be a whole number from 1 to 1440 \(got 1441\)/],
    [{ backoffMinutes: [] }, /settings queue\.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 \(got \[\]\)/],
    [{ backoffMinutes: [1, 1441] }, /settings queue\.backoffMinutes\[1\]: must be a whole number from 0 to 1440 \(got 1441\)/],
    [{ backoffMinutes: "1, -1" }, /settings queue\.backoffMinutes\[1\]: must be a whole number from 0 to 1440 \(got -1\)/],
    [{ backoffMinutes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, /settings queue\.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 \(got \[1,2,3,4,5,6,7,8,9,10,11\]\)/],
    [{ backoffMinutes: 5 }, /settings queue\.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 \(got 5\)/],
    [{ batchMax: 0 }, /settings queue\.batchMax: must be a whole number from 1 to 100 \(got 0\)/],
    [{ batchMax: 101 }, /settings queue\.batchMax: must be a whole number from 1 to 100 \(got 101\)/],
    [{ nope: 1 }, /settings queue: unknown field "nope": the fields are attempts, leaseMinutes, backoffMinutes, batchMax/],
  ];
  for (const [patch, message] of wrong) configError(() => change(patch), message);
  assert.deepEqual(read(), kept, "a refused change wrote nothing");

  // The list is a copy each time the settings are read: what a caller does to the list it was given reaches neither the ledger nor the default.
  read().backoffMinutes.push(99);
  assert.deepEqual(read(), kept);
  assert.deepEqual(QUEUE_SETTINGS.fields[2].default, [1, 5, 15, 60]);
  assert.deepEqual(DEFAULT_QUEUE_LIMITS.backoffMinutes, [1, 5, 15, 60]);
});

test("backoffMinutes: the n-th failed attempt waits for the n-th number, and the last number for every attempt after", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((attempts) => backoffMinutes(DEFAULT_QUEUE_LIMITS, attempts)), [1, 5, 15, 60, 60, 60]);
  assert.deepEqual([1, 2, 3].map((attempts) => backoffMinutes({ ...DEFAULT_QUEUE_LIMITS, backoffMinutes: [2] }, attempts)), [2, 2, 2]);
  assert.deepEqual([1, 2, 3, 4].map((attempts) => backoffMinutes({ ...DEFAULT_QUEUE_LIMITS, backoffMinutes: [0, 7, 90] }, attempts)), [0, 7, 90, 90]);
  // A list a caller left empty is no list: the default waits for every attempt, the third as the third.
  assert.deepEqual([1, 3, 9].map((attempts) => backoffMinutes({ ...DEFAULT_QUEUE_LIMITS, backoffMinutes: [] }, attempts)), [1, 15, 60]);
});

test("the registry: a validator is set for a role, got by its id, and the roles are listed once, in the order they were registered", () => {
  const registry = createValidatorRegistry();
  assert.deepEqual([registry.get("writer"), registry.roles()], [undefined, []]);
  const report = (): string[] => [];
  const verdict = async (): Promise<string[]> => ["company/runs/r-1/verdict.json: it is not JSON"];
  registry.set("writer", report);
  registry.set("reviewer", verdict);
  assert.deepEqual([registry.get("writer"), registry.get("reviewer")], [report, verdict]);
  assert.deepEqual(registry.roles(), ["writer", "reviewer"]);
  assert.equal(registry.get("librarian"), undefined, "a role without one gets the built-in check alone");

  // Set, and not added: a validator may stand over an earlier one, and the role is still listed once.
  const over = (): string[] => [];
  registry.set("writer", over);
  assert.deepEqual([registry.get("writer"), registry.roles()], [over, ["writer", "reviewer"]]);

  // One that is no function, or a role that is empty, is refused when it is registered, and changes nothing.
  assert.throws(() => registry.set("", report), TypeError);
  assert.throws(() => registry.set(" ", report), /a validator is registered for a role, and no role was given/);
  assert.throws(() => registry.set("reviewer", "not a function" as unknown as typeof report), /the validator of the role "reviewer" is not a function/);
  assert.deepEqual([registry.get("reviewer"), registry.roles()], [verdict, ["writer", "reviewer"]]);

  // Two registries keep their own: one company's validators never reach another.
  assert.deepEqual(createValidatorRegistry().roles(), []);
});
