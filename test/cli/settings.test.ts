// The settings from a terminal (§6.23): one home for every setting, the kernel's three sections first
// and then those of the company's modules, read and changed through the one function of foundation.
// What is not registered is refused before anything is written.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readSettings } from "../../src/core/index.ts";
import type { Settings, SettingsSection } from "../../src/core/index.ts";
import { QUEUE_SETTINGS } from "../../src/jobs/index.ts";
import { transportSettings, WORKER_SETTINGS } from "../../src/transports/index.ts";
import { TRANSPORT, TRANSPORTS } from "./helpers/company.ts";
import { codesOf, noModule, rig } from "./helpers/rig.ts";

/** A section a company's module added. */
const DESK: SettingsSection = { id: "desk", title: "Desk", fields: [{ key: "depth", label: "Depth", type: "integer", min: 1, max: 5, default: 2 }] };
const DEFAULTS: Settings = {
  transport: { id: "bridge" },
  queue: { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60], batchMax: 4 },
  worker: { maxJobs: 5, maxMinutes: 120, idleMinutes: 30, checkWrites: true },
};

test("15. settings lists the kernel's three sections in the order of §6.23 and then those of a fake extensions; settings set changes one, and is refused with nothing written", async (t) => {
  const r = rig(t);
  r.wire({ extensions: () => noModule({ settingsSections: () => [DESK] }) });
  const listed = await r.run("settings");
  assert.equal(listed.code, 0);
  assert.deepEqual(Object.keys(listed.line), ["ok", "settings", "sections"]);
  assert.deepEqual(listed.line.settings, { ...DEFAULTS, desk: { depth: 2 } });
  // The line holds the sections whole, as their areas define them, for the page and a person to read.
  assert.deepEqual(listed.line.sections, [transportSettings(() => true), QUEUE_SETTINGS, WORKER_SETTINGS, DESK].map((one) => JSON.parse(JSON.stringify(one))));

  // A change reaches the next command and the queue itself, which reads the ledger at each use.
  const set = await r.run("settings", "set", "queue", '{"attempts":4}');
  assert.deepEqual(set.line, { ok: true, settings: { ...DEFAULTS, queue: { ...DEFAULTS.queue, attempts: 4 }, desk: { depth: 2 } } });
  assert.equal(((await r.run("settings")).line.settings as Settings).queue.attempts, 4);
  assert.equal(r.queue.limits().attempts, 4);
  // A field of a list takes either shape (§6.23); the other fields stay.
  assert.deepEqual(((await r.run("settings", "set", "queue", '{"backoffMinutes":"2, 10"}')).line.settings as Settings).queue, { ...DEFAULTS.queue, attempts: 4, backoffMinutes: [2, 10] });
  assert.deepEqual(((await r.run("settings", "set", "queue", '{"backoffMinutes":[3]}')).line.settings as Settings).queue.backoffMinutes, [3]);
  assert.deepEqual(((await r.run("settings", "set", "desk", '{"depth":5}')).line.settings as Settings).desk, { depth: 5 }, "a section of a module is changed as any other");
  // The words after the section are the fields: a shell that lost the quotes around them splits the JSON into words.
  assert.equal(((await r.run("settings", "set", "worker", "{", '"idleMinutes":', "45", "}")).line.settings as Settings).worker.idleMinutes, 45);

  // A transport that is registered nowhere is refused before anything is written.
  const refused = await r.run("settings", "set", "transport", '{"id":"nope"}');
  assert.equal(refused.code, 1);
  assert.equal(
    refused.line.error,
    'settings transport: "nope" is not a transport that is registered: the registered ones are those of company/config/transports.json, and "bridge"',
  );
  assert.equal(((await r.run("settings")).line.settings as Settings).transport.id, "bridge");
  // A section nobody defined: a setting of the company file lives there, and not in the ledger.
  const unknown = await r.run("settings", "set", "company", '{"name":"Other"}');
  assert.equal(unknown.code, 1);
  assert.equal(unknown.line.error, "no settings section \"company\": the sections are transport, queue, worker, desk");
  // A field that is wrong is refused by its own message, with what to give.
  const cases: [section: string, json: string, error: string | RegExp][] = [
    ["queue", '{"attempts":99}', "settings queue.attempts: must be a whole number from 1 to 20 (got 99)"],
    ["queue", '{"nope":1}', 'settings queue: unknown field "nope": the fields are attempts, leaseMinutes, backoffMinutes, batchMax'],
    // What JSON says of a text that is not JSON is the machine's, and differs by its version: the rest of the line is the command's.
    ["queue", "attempts 4", /^the fields are not JSON \(.+\): give them as a JSON object, for example '\{ "attempts": 4 \}'\. settings set \{section\} \{json\}$/],
    ["queue", "[4]", "settings queue: must be a JSON object of its fields (got [4])"],
  ];
  for (const [section, json, error] of cases) {
    const run = await r.run("settings", "set", section, json);
    assert.equal(run.code, 1, json);
    assert.equal(run.line.command, "settings set");
    if (typeof error === "string") assert.equal(run.line.error, error);
    else assert.match(run.line.error as string, error);
  }
  assert.equal((await r.run("settings", "set", "queue")).line.error, "{json} is needed: settings set {section} {json}");
  // Each change wrote its event; a refused one wrote none.
  const events = await r.run("events");
  assert.deepEqual(
    (events.line.events as { message: string }[]).filter((one) => one.message.startsWith("settings changed: ")).map((one) => one.message),
    ["settings changed: worker", "settings changed: desk", "settings changed: queue", "settings changed: queue", "settings changed: queue"],
    "the newest first",
  );
});

test("15b. without the wiring the built-in transport alone is registered, and a company without a module has no other section", async (t) => {
  const r = rig(t);
  const listed = await r.run("settings");
  assert.deepEqual(Object.keys(listed.line), ["ok", "settings", "sections"]);
  assert.deepEqual((listed.line.sections as { id: string }[]).map((one) => one.id), ["transport", "queue", "worker"]);
  assert.deepEqual(listed.line.settings, DEFAULTS);
  assert.equal((await r.run("settings", "set", "transport", '{"id":"bridge"}')).code, 0);
});

test("26. with a fake extensions that names a headless transport of the transports.json of the company: settings set transport takes its id, and doctor with it in force makes no transport.unknown", async (t) => {
  const r = rig(t, { world: { transports: TRANSPORTS } });
  // Nothing wired: the command line knows the built-in transport alone, and refuses any other.
  const blind = await r.run("settings", "set", "transport", `{"id":"${TRANSPORT}"}`);
  assert.equal(blind.code, 1);
  assert.equal(blind.line.error, `settings transport: "${TRANSPORT}" is not a transport that is registered: the registered ones are those of company/config/transports.json, and "bridge"`);

  r.wire({ extensions: () => noModule({ transportIds: () => ["bridge", TRANSPORT] }) });
  const set = await r.run("settings", "set", "transport", `{"id":"${TRANSPORT}"}`);
  assert.equal(set.code, 0, set.raw);
  assert.equal(((set.line.settings as Settings).transport).id, TRANSPORT);
  assert.equal(readSettings(r.world.ctx.ledger, [transportSettings(() => true)]).transport.id, TRANSPORT, "the ledger keeps it, as the next process reads it");
  const doctor = await r.run("doctor");
  assert.equal(doctor.code, 0);
  assert.equal(codesOf(doctor.line).includes("transport.unknown"), false, `no finding of an unknown transport: ${doctor.raw}`);
  assert.equal(codesOf(doctor.line).includes("config.invalid"), false, "the transports.json of the company reads well through the doctor");
});

test("27. while a server of the company answers, settings set says of a field a server reads at its start that the change waits for the next start; with no server, nothing is said", async (t) => {
  // A module's section with one field a server reads when it starts and one it reads as it works (§6.23).
  const LAMP: SettingsSection = {
    id: "lamp",
    title: "Lamp",
    fields: [
      { key: "watt", label: "Watt", type: "integer", min: 1, max: 100, default: 40 },
      { key: "bulb", label: "Bulb", type: "string", default: "warm", whileRunning: "The bulb is read when the server starts." },
    ],
  };
  const extensions = () => noModule({ transportIds: () => ["bridge", TRANSPORT], settingsSections: () => [LAMP] });
  const r = rig(t, { world: { transports: TRANSPORTS } });
  const app = { pid: 4500, startedAt: "2026-01-15T09:00:00.000Z", uptimeSeconds: 12, root: r.root, version: "0.0.0" };
  // The port of the company is 0, and `server.json` is not there: there is no port to ask, so nothing is said.
  r.wire({ extensions, probe: () => ({ port: null, answer: null }) });
  const quiet = await r.run("settings", "set", "transport", `{"id":"${TRANSPORT}"}`);
  assert.equal(quiet.code, 0, quiet.raw);
  assert.deepEqual(Object.keys(quiet.line), ["ok", "settings"], "no server, no note");

  // This company's server answers: the setting is written, and the line says what the server goes on with.
  r.wire({ extensions, probe: () => ({ port: 4500, answer: { ok: true, app } }) });
  const set = await r.run("settings", "set", "transport", '{"id":"bridge"}');
  assert.equal(set.code, 0, set.raw);
  assert.equal((set.line.settings as Settings).transport.id, "bridge", "the setting is the new one");
  assert.equal(set.line.note, "The transport in force changes at the next start of the server: the one it started with goes on until then. A transport that a role comes to name is started at the next start too.");
  // The sentence is the field's own, the one the page shows beside the field.
  assert.equal(set.line.note, transportSettings(() => true).fields[0].whileRunning);
  // Of a module's section: said for the field the patch names, and for that one alone.
  assert.equal((await r.run("settings", "set", "lamp", '{"bulb":"cold"}')).line.note, "The bulb is read when the server starts.");
  assert.deepEqual(Object.keys((await r.run("settings", "set", "lamp", '{"watt":60}')).line), ["ok", "settings"]);
  // A section a server reads as it works says nothing.
  assert.deepEqual(Object.keys((await r.run("settings", "set", "queue", '{"attempts":4}')).line), ["ok", "settings"]);

  // Another company's server, or another program, on the port: it is no server of this company, and nothing is said.
  r.wire({ extensions, probe: () => ({ port: 4500, answer: { ok: true, app: { ...app, root: `${r.root}-beside` } } }) });
  assert.deepEqual(Object.keys((await r.run("settings", "set", "transport", `{"id":"${TRANSPORT}"}`)).line), ["ok", "settings"]);
  r.wire({ extensions, probe: () => ({ port: 4500, answer: { ok: true } }) });
  assert.deepEqual(Object.keys((await r.run("settings", "set", "lamp", '{"bulb":"warm"}')).line), ["ok", "settings"]);
  // A probe that fails is no fault of the command: the setting is written, and the line goes out without the note.
  r.wire({
    extensions,
    probe: () => {
      throw new Error("the ledger is locked");
    },
  });
  const blind = await r.run("settings", "set", "transport", `{"id":"${TRANSPORT}"}`);
  assert.deepEqual([blind.code, Object.keys(blind.line), (blind.line.settings as Settings).transport.id], [0, ["ok", "settings"], TRANSPORT]);
});
