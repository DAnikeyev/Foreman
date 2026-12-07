import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, ConfigError, execute, iso, loadCompany, queryOne, readSettings, recentEvents } from "../../src/core/index.ts";
import type { SettingsSection } from "../../src/core/index.ts";
import { configError, literal } from "./helpers/check.ts";
import { makeWorld } from "./helpers/world.ts";
import type { World } from "./helpers/world.ts";

const QUEUE: SettingsSection = {
  id: "queue",
  title: "Queue",
  fields: [
    { key: "attempts", label: "Attempts", type: "integer", min: 1, max: 20, default: 3 },
    { key: "leaseMinutes", label: "Lease (minutes)", type: "integer", min: 1, max: 1440, default: 30 },
    { key: "backoffMinutes", label: "Backoff (minutes)", type: "integer[]", min: 0, max: 1440, minItems: 1, maxItems: 10, default: [1, 5, 15, 60] },
  ],
};

/** A section a company module may add: one field of every type. */
const DESK: SettingsSection = {
  id: "desk",
  title: "Desk",
  fields: [
    { key: "quiet", label: "Quiet", type: "boolean", default: false },
    { key: "rate", label: "Rate", type: "number", min: 0, max: 1, default: 0.5 },
    { key: "cities", label: "Cities", type: "string[]", minItems: 1, maxItems: 3, default: ["Oslo"] },
    { key: "tone", label: "Tone", type: "string", options: ["plain", "warm"], default: "plain" },
    { key: "owner", label: "Owner", type: "string", default: "nobody" },
  ],
};

function store(world: World, key: string, value: string): void {
  execute(world.ctx.ledger, "INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value, iso(0)]);
}

const stored = (world: World, key: string): string | null => {
  const value = queryOne(world.ctx.ledger, "SELECT value FROM settings WHERE key = ?", [key])?.value;
  return typeof value === "string" ? value : null;
};

test("each setting has one home: the company file refuses the key of a section of the ledger, and a section reads nothing of the file", (t) => {
  // The structure of the company is in the file. What changes while it runs is in the ledger. No key
  // is in both, so there is no value that could win over another: each has one place, known ahead.
  assert.throws(
    () => makeWorld({ company: { queue: { attempts: 9 } } }),
    (error: unknown) => error instanceof ConfigError && /company\/config\/company\.json: unknown field "queue"/.test(error.message),
  );
  assert.throws(
    () => makeWorld({ company: { transport: "bridge" } }),
    (error: unknown) => error instanceof ConfigError && /unknown field "transport"/.test(error.message),
  );

  const world = makeWorld({ company: { name: "Desk", limits: { promptChars: 4000 } } });
  t.after(() => world.close());
  changeSettings(world.ctx, [QUEUE], "queue", { attempts: 7 });
  assert.equal(readSettings(world.ctx.ledger, [QUEUE]).queue.attempts, 7, "the ledger alone says what attempts is");
  const file = loadCompany(world.root) as unknown as Record<string, unknown>;
  assert.equal("attempts" in file, false, "the file has no such key, and never lays a value over the ledger's");
  assert.equal(file.name, "Desk");
  assert.deepEqual((file.limits as { promptChars: number }).promptChars, 4000, "the file alone says what the limits are");
});

test("every type of field is checked at a write, and the message says what to give", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const change = (patch: Record<string, unknown>): unknown => changeSettings(world.ctx, [DESK], "desk", patch).desk;
  const wrong: [patch: Record<string, unknown>, message: string][] = [
    [{ quiet: 1 }, "settings desk.quiet: must be true or false (got 1)"],
    [{ quiet: "true" }, 'settings desk.quiet: must be true or false (got "true")'],
    [{ rate: "0.5" }, 'settings desk.rate: must be a number from 0 to 1 (got "0.5")'],
    [{ rate: 1.5 }, "settings desk.rate: must be a number from 0 to 1 (got 1.5)"],
    [{ cities: [] }, "settings desk.cities: must be a list of 1 to 3 texts (got [])"],
    [{ cities: ["Oslo", 5] }, "settings desk.cities[1]: must be a non-empty text (got 5)"],
    [{ cities: "Oslo, ,Bergen, Trondheim, Tromso" }, 'settings desk.cities: must be a list of 1 to 3 texts (got "Oslo, ,Bergen, Trondheim, Tromso")'],
    [{ tone: "cold" }, 'settings desk.tone: must be one of plain, warm (got "cold")'],
    [{ owner: "" }, 'settings desk.owner: must be a non-empty text (got "")'],
    [{ owner: "  " }, 'settings desk.owner: must be a non-empty text (got "  ")'],
  ];
  for (const [patch, message] of wrong) configError(() => change(patch), message);
  assert.equal(stored(world, "desk"), null, "nothing was written");

  assert.deepEqual(change({ quiet: true, rate: 0.25, tone: "warm" }), { quiet: true, rate: 0.25, cities: ["Oslo"], tone: "warm", owner: "nobody" });
  assert.deepEqual(change({ cities: "Oslo, Bergen ,Trondheim" }), { quiet: true, rate: 0.25, cities: ["Oslo", "Bergen", "Trondheim"], tone: "warm", owner: "nobody" }, "a text of items for a list of texts");
  assert.equal(stored(world, "desk"), '{"quiet":true,"rate":0.25,"tone":"warm","cities":["Oslo","Bergen","Trondheim"]}');
});

test("the values a read gives belong to the read: a list changed by the caller reaches neither the next read nor the definition", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const lists = (): number[] => readSettings(world.ctx.ledger, [QUEUE]).queue.backoffMinutes as number[];
  lists().push(99);
  assert.deepEqual(lists(), [1, 5, 15, 60], "the default was not changed");
  assert.deepEqual(QUEUE.fields[2].default, [1, 5, 15, 60]);
  changeSettings(world.ctx, [QUEUE], "queue", { backoffMinutes: [2, 10] });
  lists().push(99);
  assert.deepEqual(lists(), [2, 10], "the stored list was not changed");
});

test("sections that clash, or whose definition is wrong, are refused: an id twice, an id or a key of the wrong shape, a key twice, a default that does not fit its own field", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const [attempts] = QUEUE.fields;
  configError(() => readSettings(ledger, [QUEUE, QUEUE]), 'settings section "queue" is defined twice: each setting has one section');
  configError(() => readSettings(ledger, [{ ...QUEUE, id: "Desk" }]), 'settings section "Desk": the id must match ^[a-z][a-z0-9-]*$');
  configError(() => readSettings(ledger, [{ ...QUEUE, fields: [{ ...attempts, key: "Attempts" }] }]), 'settings section "queue": the key "Attempts" must match ^[a-z][A-Za-z0-9]*$');
  configError(() => readSettings(ledger, [{ ...QUEUE, fields: [attempts, attempts] }]), 'settings section "queue": the field "attempts" is defined twice');
  configError(
    () => readSettings(ledger, [{ ...QUEUE, fields: [{ ...attempts, default: 0 }] }]),
    'settings section "queue": the default of "attempts": must be a whole number from 1 to 20 (got 0)',
  );
  configError(() => changeSettings(world.ctx, [QUEUE, QUEUE], "queue", { attempts: 4 }), /is defined twice/);
  assert.equal(stored(world, "queue"), null, "nothing was written");
});

test("the settings are there after a reopening, and a change made by another context is read", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  changeSettings(world.ctx, [QUEUE], "queue", { attempts: 6 });
  const other = world.reopen();
  assert.equal(readSettings(other.ledger, [QUEUE]).queue.attempts, 6);
  changeSettings(other, [QUEUE], "queue", { leaseMinutes: 20 });
  assert.deepEqual(readSettings(world.ctx.ledger, [QUEUE]).queue, { attempts: 6, leaseMinutes: 20, backoffMinutes: [1, 5, 15, 60] });
  assert.equal(stored(world, "queue"), '{"attempts":6,"leaseMinutes":20}');
});

test("what a read cannot use is replaced by the next write of the section; a write that would keep a wrong stored value writes nothing", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ctx = world.ctx;
  const defaults = '{"attempts":3,"leaseMinutes":30,"backoffMinutes":[1,5,15,60]}';

  // A field of a definition that is gone.
  store(world, "queue", '{"attempts":3,"gone":1}');
  configError(
    () => readSettings(ctx.ledger, [QUEUE]),
    new RegExp(
      `^the stored setting queue\\.gone is a field nobody knows: the fields are attempts, leaseMinutes, backoffMinutes\\. Write the section again with "settings set queue '${literal(defaults)}'" and it is forgotten$`,
    ),
  );
  changeSettings(ctx, [QUEUE], "queue", { attempts: 3 });
  assert.equal(stored(world, "queue"), '{"attempts":3}', "the field nobody knows is gone, and nothing else changed");
  assert.deepEqual(readSettings(ctx.ledger, [QUEUE]).queue, { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60] });

  // A row that is no JSON object.
  store(world, "queue", "not an object");
  configError(() => readSettings(ctx.ledger, [QUEUE]), new RegExp(`^the stored setting queue is not a JSON object\\. Write the section again with "settings set queue '${literal(defaults)}'"$`));
  const events = recentEvents(ctx.ledger).length;
  changeSettings(ctx, [QUEUE], "queue", {});
  assert.equal(stored(world, "queue"), "{}", "the row that could not be read was replaced");
  assert.equal(recentEvents(ctx.ledger).length, events + 1);
  assert.deepEqual(readSettings(ctx.ledger, [QUEUE]).queue, { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60] });

  // A wrong stored value that the change does not touch.
  store(world, "queue", '{"attempts":0}');
  const before = recentEvents(ctx.ledger).length;
  configError(() => changeSettings(ctx, [QUEUE], "queue", { leaseMinutes: 45 }), `the stored setting queue.attempts: must be a whole number from 1 to 20 (got 0). Change it with "settings set queue '{"attempts":3}'"`);
  assert.equal(stored(world, "queue"), '{"attempts":0}', "nothing was written");
  assert.equal(recentEvents(ctx.ledger).length, before, "and no event was");
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { attempts: 5, leaseMinutes: 45 }).queue, { attempts: 5, leaseMinutes: 45, backoffMinutes: [1, 5, 15, 60] }, "the change that sets the wrong field rights it");
  assert.equal(stored(world, "queue"), '{"attempts":5,"leaseMinutes":45}');
});
