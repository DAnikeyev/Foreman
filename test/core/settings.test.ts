import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, ConfigError, eventsAfter, execute, iso, query, queryOne, readSettings, recentEvents } from "../../src/core/index.ts";
import type { SettingsSection } from "../../src/core/index.ts";
import { configError, literal, refusal } from "./helpers/check.ts";
import { makeWorld } from "./helpers/world.ts";
import type { World } from "./helpers/world.ts";

const T0 = Date.parse("2026-03-02T10:00:00.000Z");

/** The section "queue" of §6.23, as jobs defines it. */
const QUEUE: SettingsSection = {
  id: "queue",
  title: "Queue",
  fields: [
    { key: "attempts", label: "Attempts", type: "integer", min: 1, max: 20, default: 3 },
    { key: "leaseMinutes", label: "Lease (minutes)", type: "integer", min: 1, max: 1440, default: 30 },
    { key: "backoffMinutes", label: "Backoff (minutes)", type: "integer[]", min: 0, max: 1440, minItems: 1, maxItems: 10, default: [1, 5, 15, 60] },
  ],
};

/** The section "worker" of §6.23, as transports defines it. */
const WORKER: SettingsSection = {
  id: "worker",
  title: "Worker",
  fields: [
    { key: "maxJobs", label: "Jobs a sitting at the most", type: "integer", min: 1, max: 100, default: 5 },
    { key: "maxMinutes", label: "Minutes a sitting at the most", type: "integer", min: 1, max: 1440, default: 120 },
    { key: "idleMinutes", label: "Minutes before a worker is missed", type: "integer", min: 1, max: 1440, default: 30 },
  ],
};

/** The section "transport" of §6.23: its validate knows the transports that are registered. */
function transportSection(registered: string[], seen?: unknown[]): SettingsSection {
  return {
    id: "transport",
    title: "Transport",
    fields: [{ key: "id", label: "Transport", type: "string", default: "bridge" }],
    validate: (values) => {
      seen?.push({ ...values });
      if (typeof values.id !== "string" || !registered.includes(values.id)) {
        throw new ConfigError(`settings transport: the transport "${String(values.id)}" is not registered; the registered ones are ${registered.join(", ")}`);
      }
    },
  };
}

const DEFAULTS = {
  transport: { id: "bridge" },
  queue: { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60] },
  worker: { maxJobs: 5, maxMinutes: 120, idleMinutes: 30 },
};

/** Writes a row as the ledger keeps it, by hand: what a read must face. */
function store(world: World, key: string, value: string): void {
  execute(world.ctx.ledger, "INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value, iso(0)]);
}

const rowOf = (world: World, key: string): unknown => queryOne(world.ctx.ledger, "SELECT value, updatedAt FROM settings WHERE key = ?", [key]);

test("18. a section with no row: its defaults", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const sections = [transportSection(["bridge"]), QUEUE, WORKER];
  assert.deepEqual(readSettings(world.ctx.ledger, sections), DEFAULTS);
  assert.deepEqual(query(world.ctx.ledger, "SELECT * FROM settings"), [], "a read writes nothing: no row was made");
  assert.deepEqual(readSettings(world.ctx.ledger, []), {});
  assert.deepEqual(Object.keys(readSettings(world.ctx.ledger, sections)), ["transport", "queue", "worker"], "in the order the sections are given");
});

test("19. a stored section over the defaults: only the stored fields change", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  store(world, "queue", '{"leaseMinutes":45}');
  store(world, "worker", '{"maxJobs":2,"idleMinutes":10}');
  assert.deepEqual(readSettings(world.ctx.ledger, [QUEUE, WORKER]), {
    queue: { attempts: 3, leaseMinutes: 45, backoffMinutes: [1, 5, 15, 60] },
    worker: { maxJobs: 2, maxMinutes: 120, idleMinutes: 10 },
  });
  // A list kept as the text a form sends is read as a write would have taken it.
  store(world, "queue", '{"backoffMinutes":"2, 10"}');
  assert.deepEqual(readSettings(world.ctx.ledger, [QUEUE]).queue.backoffMinutes, [2, 10]);
});

test("20. a stored field of the wrong type, out of range, or unknown: ConfigError names the section, the field and what is wrong", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const cases: [stored: string, message: string][] = [
    ['{"attempts":"3"}', 'the stored setting queue.attempts: must be a whole number from 1 to 20 (got "3")'],
    ['{"attempts":0}', "the stored setting queue.attempts: must be a whole number from 1 to 20 (got 0)"],
    ['{"attempts":2.5}', "the stored setting queue.attempts: must be a whole number from 1 to 20 (got 2.5)"],
    ['{"attempts":21}', "the stored setting queue.attempts: must be a whole number from 1 to 20 (got 21)"],
    ['{"leaseMinutes":true}', "the stored setting queue.leaseMinutes: must be a whole number from 1 to 1440 (got true)"],
    ['{"backoffMinutes":[1,5000]}', "the stored setting queue.backoffMinutes[1]: must be a whole number from 0 to 1440 (got 5000)"],
    ['{"backoffMinutes":[]}', "the stored setting queue.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 (got [])"],
    ['{"nope":1}', "the stored setting queue.nope is a field nobody knows: the fields are attempts, leaseMinutes, backoffMinutes"],
    ["[]", "the stored setting queue is not a JSON object"],
    ["not json at all", "the stored setting queue is not a JSON object"],
  ];
  for (const [stored, message] of cases) {
    store(world, "queue", stored);
    const error = configError(() => readSettings(world.ctx.ledger, [QUEUE]), new RegExp(`^${literal(message)}`));
    assert.match(error.message, /settings set queue/, "the message says how to right it");
  }
  // A section that is whole is read, though another is not.
  assert.deepEqual(readSettings(world.ctx.ledger, [WORKER]).worker, DEFAULTS.worker);
});

test("21. changeSettings changes the given fields, keeps the others, writes updatedAt and the event settings.changed, and is one transaction", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const sections = [transportSection(["bridge"]), QUEUE, WORKER];
  world.clock.set(T0);
  assert.deepEqual(changeSettings(world.ctx, sections, "queue", { attempts: 4 }).queue, { attempts: 4, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60] }, "it answers the settings in force");
  assert.deepEqual(rowOf(world, "queue"), { value: '{"attempts":4}', updatedAt: iso(T0) }, "the row holds what was written, and only that");

  world.clock.advance(60_000);
  const before = recentEvents(ledger).length;
  const settings = changeSettings(world.ctx, sections, "queue", { leaseMinutes: 45 });
  assert.deepEqual(settings, { ...DEFAULTS, queue: { attempts: 4, leaseMinutes: 45, backoffMinutes: [1, 5, 15, 60] } }, "the other fields stay, and the other sections");
  assert.deepEqual(rowOf(world, "queue"), { value: '{"attempts":4,"leaseMinutes":45}', updatedAt: iso(T0 + 60_000) }, "updatedAt is the moment of the change");
  const events = eventsAfter(ledger, before);
  assert.deepEqual(
    events.map((one) => [one.kind, one.message, one.data, one.at]),
    [["settings.changed", "settings changed: queue", { section: "queue" }, iso(T0 + 60_000)]],
    "one event, in the transaction",
  );
  assert.deepEqual(query(ledger, "SELECT key FROM settings ORDER BY key"), [{ key: "queue" }], "no other section was given a row");

  // One transaction: when the event cannot be written, the change is not written either.
  execute(ledger, "CREATE TRIGGER no_settings_event BEFORE INSERT ON events WHEN NEW.kind = 'settings.changed' BEGIN SELECT RAISE(ABORT, 'the log is closed'); END");
  assert.throws(() => changeSettings(world.ctx, sections, "queue", { attempts: 9 }), /the log is closed/);
  assert.deepEqual(rowOf(world, "queue"), { value: '{"attempts":4,"leaseMinutes":45}', updatedAt: iso(T0 + 60_000) }, "the change was undone with its event");
  execute(ledger, "DROP TRIGGER no_settings_event");
  assert.equal(readSettings(ledger, sections).queue.attempts, 4);
});

test("22. changeSettings with a section nobody defined: Refusal (404)", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const sections = [transportSection(["bridge"]), QUEUE, WORKER];
  refusal(() => changeSettings(world.ctx, sections, "nope", { attempts: 1 }), 404, 'no settings section "nope": the sections are transport, queue, worker');
  assert.deepEqual(query(world.ctx.ledger, "SELECT * FROM settings"), [], "nothing was written");
  assert.deepEqual(recentEvents(world.ctx.ledger), []);
  refusal(() => changeSettings(world.ctx, [], "queue", {}), 404, 'no settings section "queue": the sections are none');
});

test("23. validate of a section runs after the fields at a changeSettings alone, and its ConfigError gets through: nothing is written. readSettings runs no validate", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const seen: unknown[] = [];
  const sections = [transportSection(["bridge", "cli"], seen), QUEUE];

  configError(() => changeSettings(world.ctx, sections, "transport", { id: 5 }), "settings transport.id: must be a non-empty text (got 5)");
  assert.deepEqual(seen, [], "the fields are checked first, and validate did not run");
  configError(
    () => changeSettings(world.ctx, sections, "transport", { id: "gone" }),
    'settings transport: the transport "gone" is not registered; the registered ones are bridge, cli',
  );
  assert.deepEqual(seen, [{ id: "gone" }], "validate ran once, on the values in force");
  assert.deepEqual(query(ledger, "SELECT * FROM settings"), [], "nothing was written");
  assert.deepEqual(recentEvents(ledger), []);

  // At a read it is not run: a stored value that validate would refuse is given as it is.
  store(world, "transport", '{"id":"gone"}');
  assert.deepEqual(readSettings(ledger, sections).transport, { id: "gone" });
  assert.equal(seen.length, 1, "readSettings ran no validate");
  changeSettings(world.ctx, sections, "queue", { attempts: 2 });
  assert.equal(readSettings(ledger, sections).transport.id, "gone", "a change of another section leaves it as it is");
});

test("38. a field of a list: changeSettings takes an array and a text of items separated by commas and blanks; an item out of range is refused with its place; an empty text changes nothing", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ctx = world.ctx;
  const list = (): number[] => readSettings(ctx.ledger, [QUEUE]).queue.backoffMinutes as number[];
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: [2, 10] }).queue.backoffMinutes, [2, 10], "an array");
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: "2, 10" }).queue.backoffMinutes, [2, 10], "a text");
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: " 3\t6 ,15" }).queue.backoffMinutes, [3, 6, 15], "commas and blanks of every kind");
  assert.equal(queryOne(ctx.ledger, "SELECT value FROM settings WHERE key = 'queue'")?.value, '{"backoffMinutes":[3,6,15]}', "kept as a list");

  const wrong = "settings queue.backoffMinutes[1]: must be a whole number from 0 to 1440";
  configError(() => changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: [1, 9999] }), `${wrong} (got 9999)`);
  configError(() => changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: "1, soon" }), `${wrong} (got "soon")`);
  // A list is JSON: there a number is a number, and the digits of a text are not one.
  configError(() => changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: [1, "5"] }), `${wrong} (got "5")`);
  configError(() => changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: [] }), "settings queue.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 (got [])");
  configError(() => changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: 5 }), "settings queue.backoffMinutes: must be a list of 1 to 10 whole numbers, each from 0 to 1440 (got 5)");

  // An empty text is left out, so it changes nothing: not the row, not the event.
  const row = rowOf(world, "queue");
  const events = recentEvents(ctx.ledger).length;
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: "" }).queue.backoffMinutes, [3, 6, 15]);
  assert.deepEqual(changeSettings(ctx, [QUEUE], "queue", { backoffMinutes: " , " }).queue.backoffMinutes, [3, 6, 15]);
  assert.deepEqual(rowOf(world, "queue"), row);
  assert.equal(recentEvents(ctx.ledger).length, events);
  assert.deepEqual(list(), [3, 6, 15]);
});

test("a field nobody knows in the change, and a change that is no object, are refused before anything is written", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  configError(() => changeSettings(world.ctx, [QUEUE], "queue", { attempts: 4, nope: 1 } as Record<string, unknown>), "settings queue: unknown field \"nope\": the fields are attempts, leaseMinutes, backoffMinutes");
  configError(() => changeSettings(world.ctx, [QUEUE], "queue", null as unknown as Record<string, unknown>), "settings queue: must be a JSON object of its fields (got null)");
  configError(() => changeSettings(world.ctx, [QUEUE], "queue", [4] as unknown as Record<string, unknown>), /must be a JSON object of its fields \(got \[4\]\)/);
  configError(() => changeSettings(world.ctx, [QUEUE], "queue", { attempts: "4" }), 'settings queue.attempts: must be a whole number from 1 to 20 (got "4")');
  configError(() => changeSettings(world.ctx, [QUEUE], "queue", { attempts: true }), "settings queue.attempts: must be a whole number from 1 to 20 (got true)");
  assert.deepEqual(query(ledger, "SELECT * FROM settings"), []);
  assert.deepEqual(recentEvents(ledger), []);
  changeSettings(world.ctx, [QUEUE], "queue", { attempts: 4, leaseMinutes: undefined } as Record<string, unknown>);
  assert.deepEqual(rowOf(world, "queue"), { value: '{"attempts":4}', updatedAt: iso(world.clock.now()) }, "a field given as undefined is left out");
});
