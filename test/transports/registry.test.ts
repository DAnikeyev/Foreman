// The transports by name (§6.12), the one that is built in, and the two settings sections of this area
// (§6.23): tests 1, 2 and 27 of section 7.7.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, readSettings, recentEvents } from "../../src/core/index.ts";
import { createBridgeTransport, createTransportRegistry, transportSettings, WORKER_SETTINGS, writesAreChecked } from "../../src/transports/index.ts";
import type { TransportDefinition } from "../../src/transports/index.ts";
import { configError } from "../core/helpers/check.ts";
import { rig, stopped, turns } from "./helpers/rig.ts";

const bridgeStart = createBridgeTransport().start;

test("1. bridge: start gives a handle whose state has no child, no exit and no error, and stop resolves", async (t) => {
  const r = rig(t);
  const job = r.task();
  const bridge = createBridgeTransport();
  assert.deepEqual([bridge.id, bridge.title], ["bridge", "Bridge"], "the id is the one the settings name by default");

  const handle = bridge.start({ ctx: r.world.ctx, queue: r.queue });
  assert.equal(handle.id, "bridge");
  const state = handle.state();
  assert.deepEqual(state, { id: "bridge", running: [], lastExit: null, lastError: null });

  // Nothing is started for a job that waits: with the bridge the workers come to the queue by themselves. A few turns of the event loop, and the job is where it was.
  await turns();
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.leasedBy, r.kinds()], ["queued", null, ["job.created"]]);

  // A state is a fresh object each time: what a caller does with one changes nothing in the transport.
  const taken = handle.state();
  taken.running.push({ jobId: job.id, attempt: 1, pid: 1, startedAt: "2026-01-15T09:00:00.000Z" });
  taken.lastExit = { jobId: job.id, code: 0, at: "2026-01-15T09:00:00.000Z", tail: "" };
  taken.lastError = "changed by a caller";
  assert.deepEqual(handle.state(), { id: "bridge", running: [], lastExit: null, lastError: null });

  await stopped(handle);
  await stopped(handle);
  assert.deepEqual(handle.state(), { id: "bridge", running: [], lastExit: null, lastError: null }, "a stop changes nothing in a transport that starts nothing");
});

test("2. the registry: three definitions, get and ids; an id twice and an id of the wrong shape are refused", () => {
  const registry = createTransportRegistry();
  const definition = (id: string, title = id.toUpperCase()): TransportDefinition => ({ id, title, start: bridgeStart });
  assert.deepEqual([registry.get("one"), registry.ids()], [undefined, []]);

  for (const id of ["one", "two-2", "three"]) registry.add(definition(id));
  assert.deepEqual(registry.ids(), ["one", "two-2", "three"], "in the order they were added");
  assert.equal(registry.get("two-2")?.title, "TWO-2", "the definition itself is given back, whole");
  assert.equal(registry.get("nobody"), undefined);
  assert.equal(registry.get("One"), undefined, "an id is what it is, in lower case");

  configError(() => registry.add(definition("one")), 'the transport "one" is registered twice: each transport has its own id');
  for (const wrong of ["One", "1st", "-one", "one two", "one/two", "one_2", "", "öne"]) {
    configError(
      () => registry.add(definition(wrong)),
      `the transport "${wrong}" is not registered: its id must match ^[a-z][a-z0-9-]*$, and name it as a worker is named`,
    );
  }
  // A definition without an id is refused as one: the word "undefined" is not taken for an id.
  const noId = { title: "No id", start: bridgeStart } as unknown as TransportDefinition;
  configError(() => registry.add(noId), 'the transport "undefined" is not registered: its id must match ^[a-z][a-z0-9-]*$, and name it as a worker is named');

  assert.deepEqual(registry.ids(), ["one", "two-2", "three"], "a refusal changes nothing");

  // As the composition root adds them: bridge first, then one for each entry of the file.
  const root = createTransportRegistry();
  root.add(createBridgeTransport());
  root.add(definition("night"));
  assert.deepEqual(root.ids(), ["bridge", "night"]);
});

test("27. the sections: transportSettings refuses an unknown transport at a changeSettings, and readSettings gives a stored id that is not registered any more as it is; WORKER_SETTINGS has its four fields with their ranges", (t) => {
  const r = rig(t);
  const { ctx } = r.world;
  const registered = new Set(["bridge", "cli"]);
  const transport = transportSettings((id) => registered.has(id));
  assert.deepEqual([transport.id, transport.title, transport.fields.map((field) => field.key)], ["transport", "Transport", ["id"]]);
  assert.deepEqual(readSettings(ctx.ledger, [transport]), { transport: { id: "bridge" } }, "the transport in force by default is bridge");

  changeSettings(ctx, [transport], "transport", { id: "cli" });
  assert.deepEqual(readSettings(ctx.ledger, [transport]).transport, { id: "cli" }, "one that is registered is written");
  configError(
    () => changeSettings(ctx, [transport], "transport", { id: "nope" }),
    'settings transport: "nope" is not a transport that is registered: the registered ones are those of company/config/transports.json, and "bridge"',
  );
  assert.deepEqual(readSettings(ctx.ledger, [transport]).transport, { id: "cli" }, "and nothing was written");
  // The field is checked before the section is: a value that is no text never reaches the transport.
  configError(() => changeSettings(ctx, [transport], "transport", { id: "" }), 'settings transport.id: must be a non-empty text (got "")');
  configError(() => changeSettings(ctx, [transport], "transport", { id: 3 }), "settings transport.id: must be a non-empty text (got 3)");

  // A transport that left the file after its id was written: the value is read as it is, and it is no error of settings (D82).
  registered.delete("cli");
  assert.deepEqual(readSettings(ctx.ledger, [transport]).transport, { id: "cli" });
  configError(
    () => changeSettings(ctx, [transport], "transport", { id: "cli" }),
    'settings transport: "cli" is not a transport that is registered: the registered ones are those of company/config/transports.json, and "bridge"',
  );
  assert.equal(recentEvents(ctx.ledger, 500).filter((one) => one.kind === "settings.changed").length, 1, "one change was made, and one alone");

  assert.deepEqual([WORKER_SETTINGS.id, WORKER_SETTINGS.title], ["worker", "Worker"]);
  assert.deepEqual(
    WORKER_SETTINGS.fields.map((field) => [field.key, field.label, field.type, field.min, field.max, field.default]),
    [
      ["maxJobs", "Jobs a sitting", "integer", 1, 100, 5],
      ["maxMinutes", "Minutes a sitting", "integer", 1, 1440, 120],
      ["idleMinutes", "Idle (minutes)", "integer", 1, 1440, 30],
      ["checkWrites", "Check what a job wrote", "boolean", undefined, undefined, true],
    ],
  );
  assert.deepEqual(readSettings(ctx.ledger, [WORKER_SETTINGS]).worker, { maxJobs: 5, maxMinutes: 120, idleMinutes: 30, checkWrites: true });
  for (const [key, value, range] of [
    ["maxJobs", 101, "1 to 100"],
    ["maxJobs", 0, "1 to 100"],
    ["maxJobs", 2.5, "1 to 100"],
    ["maxMinutes", 1441, "1 to 1440"],
    ["idleMinutes", 0, "1 to 1440"],
  ] as const) {
    configError(() => changeSettings(ctx, [WORKER_SETTINGS], "worker", { [key]: value }), `settings worker.${key}: must be a whole number from ${range} (got ${value})`);
  }
  // The write-set check is on by default, and is one of two things (§6.2.8): a text that says no is not false.
  configError(() => changeSettings(ctx, [WORKER_SETTINGS], "worker", { checkWrites: "false" }), 'settings worker.checkWrites: must be true or false (got "false")');
  assert.deepEqual(changeSettings(ctx, [WORKER_SETTINGS], "worker", { maxJobs: 2 }).worker, { maxJobs: 2, maxMinutes: 120, idleMinutes: 30, checkWrites: true }, "a field left out stays");
  assert.equal(writesAreChecked(ctx.ledger), true, "and read as it stands");
  changeSettings(ctx, [WORKER_SETTINGS], "worker", { checkWrites: false });
  assert.equal(writesAreChecked(ctx.ledger), false);
});
