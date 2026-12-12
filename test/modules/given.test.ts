// What a module hands to the registries of other areas (§6.15): a timer, a step, a transport, a report
// handler, a validator, hooks and a settings section are read before anything of the module is kept,
// with the module named in the refusal. And `moduleApi()`, what a company module is given (test 11).

import assert from "node:assert/strict";
import { test } from "node:test";
import { configError, literal } from "../core/helpers/check.ts";
import * as core from "../../src/core/index.ts";
import type { SettingsSection } from "../../src/core/index.ts";
import { createModuleRegistry, html, moduleApi, pathUrl, raw } from "../../src/modules/index.ts";
import type { Module } from "../../src/modules/index.ts";
import type { PipelineHooks, StageDefinition } from "../../src/pipeline/index.ts";
import type { ReportSectionHandler } from "../../src/roles/index.ts";
import type { TimerDefinition } from "../../src/timers/index.ts";
import type { TransportDefinition } from "../../src/transports/index.ts";
import * as fixture from "./helpers/registry.ts";

const { HANDLER, SECTION, STEP, TIMER, TRANSPORT, VALIDATE, fresh, handlerOf, snapshot, targets } = fixture;

type Given = NonNullable<Module["validators"]>[number];
type Field = SettingsSection["fields"][number];

test("what a module hands to other registries is read first: a timer, a step, a transport, a report handler, a validator and hooks", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  const timer = (id: string): TimerDefinition => ({ ...TIMER, id });
  // A module's timer and step are named under the module's id (§6.4.1, §6.3.11): so nobody else's name is taken.
  for (const id of ["daily", "routine", "role:writer", "desks:daily", "desk:desk:daily"]) {
    configError(() => registry.register({ id: "desk", title: "Desk", timers: [timer(id)] }), new RegExp(`^the module "desk": the timer "${literal(id)}" is not registered: a module's timer is named "\\{module id\\}:\\{name\\}", as "desk:name"$`));
  }
  for (const id of ["Desk:Daily", "desk:Daily", "desk:"]) {
    configError(() => registry.register({ id: "desk", title: "Desk", timers: [timer(id)] }), new RegExp(`^the module "desk": timer id must match \\^\\[a-z\\]\\[a-z0-9-\\]\\*\\(:\\[a-z0-9\\]\\[a-z0-9-\\]\\*\\)\\*\\$ \\(got ${literal(JSON.stringify(id))}\\)$`));
  }
  // The spec is the timers' own reading: its message is theirs, and it names the module and the timer.
  const timerOf = (change: Record<string, unknown>): TimerDefinition => ({ ...TIMER, ...change }) as unknown as TimerDefinition;
  const give = (module: Module, message: RegExp): void => {
    configError(() => registry.register(module), message);
  };
  give({ id: "desk", title: "Desk", timers: [timerOf({ spec: { kind: "daily", time: "9:00" } })] }, /^the module "desk": the timer "desk:daily": time must be "HH:MM", from 00:00 to 23:59 \(got "9:00"\)$/);
  give({ id: "desk", title: "Desk", timers: [timerOf({ spec: { kind: "interval", time: "09:00" } })] }, /^the module "desk": the timer "desk:daily": time is not used by an interval timer: give .*$/);
  give({ id: "desk", title: "Desk", timers: [timerOf({ spec: { kind: "weekly", weekday: 7, time: "09:00" } })] }, /^the module "desk": the timer "desk:daily": weekday must be a whole number from 0 to 6, with Sunday = 0 \(got 7\)$/);
  give({ id: "desk", title: "Desk", timers: [timerOf({ spec: "every day" })] }, /^the module "desk": the timer "desk:daily": the spec must be an object with a "kind" \(got "every day"\)/);
  give({ id: "desk", title: "Desk", timers: [timerOf({ fire: "x" })] }, /^the module "desk": the timer "desk:daily": fire must be a function \(got "x"\)$/);
  give({ id: "desk", title: "Desk", timers: [timerOf({ title: "" })] }, /^the module "desk": the timer "desk:daily": title must be a non-empty text \(got ""\)$/);
  give({ id: "desk", title: "Desk", timers: ["a timer" as unknown as TimerDefinition] }, /^the module "desk": a timer must be an object with an id, a title, a spec and a fire \(got "a timer"\)$/);
  const stepOf = (change: Record<string, unknown>): StageDefinition => ({ ...STEP, ...change }) as unknown as StageDefinition;
  give({ id: "desk", title: "Desk", steps: [stepOf({ id: "publish" })] }, /^the module "desk": the step "publish" is not registered: a module's step is named "\{module id\}:\{name\}", as "desk:name"$/);
  give({ id: "desk", title: "Desk", steps: [stepOf({ id: "other:publish" })] }, /^the module "desk": the step "other:publish" is not registered/);
  give({ id: "desk", title: "Desk", steps: [stepOf({ effect: "outside" })] }, /^the module "desk": the step "desk:publish": effect must be "internal" or "external" \(got "outside"\)$/);
  give({ id: "desk", title: "Desk", steps: [stepOf({ run: null })] }, /^the module "desk": the step "desk:publish": run must be a function \(got null\)$/);
  give({ id: "desk", title: "Desk", steps: [stepOf({ title: " " })] }, /^the module "desk": the step "desk:publish": title must be a non-empty text \(got " "\)$/);
  give({ id: "desk", title: "Desk", steps: ["a step" as unknown as StageDefinition] }, /^the module "desk": a step must be an object with an id, a title, an effect and a run \(got "a step"\)$/);
  // The transport that is built in is the kernel's.
  const transportOf = (change: Record<string, unknown>): TransportDefinition => ({ ...TRANSPORT, ...change }) as unknown as TransportDefinition;
  give({ id: "desk", title: "Desk", transports: [transportOf({ id: "bridge" })] }, /^the module "desk": the transport "bridge" is not registered: "bridge" is the transport the kernel builds in$/);
  give({ id: "desk", title: "Desk", transports: [transportOf({ id: "Desk CLI" })] }, /^the module "desk": a transport id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "Desk CLI"\)$/);
  give({ id: "desk", title: "Desk", transports: [transportOf({ start: "x" })] }, /^the module "desk": the transport "desk-cli": start must be a function \(got "x"\)$/);
  give({ id: "desk", title: "Desk", transports: [transportOf({ title: "" })] }, /^the module "desk": the transport "desk-cli": title must be a non-empty text \(got ""\)$/);
  give({ id: "desk", title: "Desk", transports: ["a transport" as unknown as TransportDefinition] }, /^the module "desk": a transport must be an object with an id, a title and a start \(got "a transport"\)$/);
  // One heading, one handler, in any case (§6.9): the heading is compared as the registry of the roles keeps it.
  give({ id: "desk", title: "Desk", reportHandlers: [HANDLER, handlerOf({ heading: " follow-UPS " })] }, /^the module "desk": a report handler for the heading " follow-UPS " is registered twice$/);
  give({ id: "desk", title: "Desk", reportHandlers: [handlerOf({ heading: "" })] }, /^the module "desk": reportHandlers\[0\]: heading must be the text of an ATX heading \(got ""\)$/);
  give({ id: "desk", title: "Desk", reportHandlers: [handlerOf({ handle: 1 })] }, /^the module "desk": reportHandlers\[0\]: handle must be a function \(got 1\)/);
  give({ id: "desk", title: "Desk", reportHandlers: ["a handler" as unknown as ReportSectionHandler] }, /^the module "desk": reportHandlers\[0\] must be an object with a heading and a handle \(got "a handler"\)$/);
  give({ id: "desk", title: "Desk", validators: [{ role: " ", validate: VALIDATE }] }, /^the module "desk": validators\[0\]: role must be the id of a role \(got " "\)$/);
  give({ id: "desk", title: "Desk", validators: [{ role: "writer", validate: "x" } as unknown as Given] }, /^the module "desk": validators\[0\]: validate must be a function \(got "x"\)$/);
  give({ id: "desk", title: "Desk", validators: ["a validator" as unknown as Given] }, /^the module "desk": validators\[0\] must be an object with a role and a validate \(got "a validator"\)$/);
  // Hooks are called at four moments, and at no other (§6.3.12): a member of another name would wait for ever.
  give({ id: "desk", title: "Desk", hooks: { runEnded: "x" } as unknown as PipelineHooks }, /^the module "desk": hooks: runEnded must be a function, or left out \(got "x"\)$/);
  give({ id: "desk", title: "Desk", hooks: { beforeStage: () => undefined } as unknown as PipelineHooks }, /^the module "desk": hooks: there is no moment "beforeStage" at which hooks are called: the moments are runStarted, stageStarted, stageEnded and runEnded$/);
  give({ id: "desk", title: "Desk", hooks: [] as unknown as PipelineHooks }, /^the module "desk": hooks must be an object whose members are runStarted, stageStarted, stageEnded and runEnded \(got \[\]\)$/);
  give({ id: "desk", title: "Desk", hooks: "none" as unknown as PipelineHooks }, /^the module "desk": hooks must be an object whose members are runStarted, stageStarted, stageEnded and runEnded \(got "none"\)$/);
  assert.deepEqual(snapshot(registry, handed), fresh());

  // What is right reaches the targets; the same name again, from another module, is refused here, and nothing reaches the targets.
  registry.register({
    id: "desk",
    title: "Desk",
    timers: [TIMER, { ...TIMER, id: "desk:weekly", spec: { kind: "weekly", weekday: 1, time: "09:00" } }],
    steps: [STEP],
    transports: [TRANSPORT],
    reportHandlers: [HANDLER],
    validators: [{ role: "writer", validate: VALIDATE }],
    hooks: {},
  });
  assert.equal(handed.timers.length, 2);
  assert.deepEqual(handed.steps, [STEP]);
  assert.deepEqual(handed.transports, [TRANSPORT]);
  assert.deepEqual(handed.handlers, [HANDLER]);
  assert.deepEqual(handed.hooks, [["desk", {}]]);
  give({ id: "shelf", title: "Shelf", transports: [TRANSPORT] }, /^the module "shelf": the transport "desk-cli" is registered twice$/);
  give({ id: "shelf", title: "Shelf", reportHandlers: [handlerOf({ heading: "FOLLOW-ups" })] }, /^the module "shelf": a report handler for the heading "FOLLOW-ups" is registered twice$/);
  // A timer and a step of another module's name are refused as not its to give, before anything else of the module is read.
  give({ id: "shelf", title: "Shelf", timers: [TIMER], transports: [TRANSPORT] }, /^the module "shelf": the timer "desk:daily" is not registered/);
  give({ id: "shelf", title: "Shelf", steps: [STEP] }, /^the module "shelf": the step "desk:publish" is not registered/);
  assert.deepEqual(
    Object.fromEntries(Object.entries(handed).map(([what, given]) => [what, given.length])),
    { settings: 0, timers: 2, steps: 1, validators: 1, handlers: 1, transports: 1, hooks: 1 },
  );
  // A role may be given the validator that stands over an earlier one's (§7.8): the same role twice is not refused.
  registry.register({ id: "shelf", title: "Shelf", validators: [{ role: "writer", validate: VALIDATE }] });
  assert.deepEqual(handed.validators, [
    ["writer", VALIDATE],
    ["writer", VALIDATE],
  ]);
});

test("a settings section is read as foundation reads a field (§7.1): a default that its own field refuses is refused here, with the module named", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  const field = (change: Record<string, unknown>): Field => ({ ...SECTION.fields[0], ...change }) as Field;
  const section = (fields: unknown[], extra: Record<string, unknown> = {}): SettingsSection => ({ ...SECTION, fields, ...extra }) as unknown as SettingsSection;
  const give = (sections: unknown, message: RegExp): void => {
    configError(() => registry.register({ id: "desk", title: "Desk", settings: sections } as unknown as Module), message);
  };
  // The section.
  give([{ ...SECTION, id: "Desk" }], /^the module "desk": a settings section id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "Desk"\)$/);
  give([{ ...SECTION, title: "" }], /^the module "desk": the settings section "desk": title must be a non-empty text \(got ""\)$/);
  give([{ ...SECTION, fields: "rate" }], /^the module "desk": the settings section "desk": fields must be an array of \{ key, label, type, default \} \(got "rate"\)$/);
  give([{ ...SECTION, validate: "x" }], /^the module "desk": the settings section "desk": validate must be a function, or left out \(got "x"\)$/);
  give(["a section"], /^the module "desk": a settings section must be an object with an id, a title and its fields \(got "a section"\)$/);
  // Its fields.
  const where = `^the module "desk": the settings section "desk": fields\\[0\\]`;
  const ofField = `^the module "desk": the settings section "desk": fields\\[0\\] \\(the field "rate"\\)`;
  give([section([field({ key: "Rate" })])], new RegExp(`${where}: key must match \\^\\[a-z\\]\\[A-Za-z0-9\\]\\*\\$ \\(got "Rate"\\)$`));
  give([section([field({ key: "rate" }), field({ key: "rate" })])], /^the module "desk": the settings section "desk": fields\[1\] \(the field "rate"\) is in the section twice$/);
  give([section([field({ label: "" })])], new RegExp(`${ofField}: label must be a non-empty text \\(got ""\\)$`));
  give([section([field({ type: "text" })])], new RegExp(`${ofField}: type must be one of boolean, integer, number, string, string\\[\\], integer\\[\\] \\(got "text"\\)$`));
  give([section([field({ default: undefined })])], new RegExp(`${ofField}: the default is needed, for a field that was never written has it \\(got undefined\\)$`));
  give([section([field({ default: 40 })])], new RegExp(`${where}: the default of "rate" is not what the field takes \\(type integer from 1 to 10\\) \\(got 40\\)$`));
  give([section([field({ default: 2.5 })])], /the default of "rate" is not what the field takes \(type integer from 1 to 10\) \(got 2\.5\)/);
  give([section([field({ max: "10" })])], /the field "rate"\): max must be a number \(got "10"\)/);
  give([section([field({ minItems: "2" })])], /the field "rate"\): minItems must be a number \(got "2"\)/);
  give([section([field({ maxItems: Number.NaN })])], /the field "rate"\): maxItems must be a number \(got NaN\)/);
  give([section([field({ options: "a" })])], /the field "rate"\): options must be an array of texts \(got "a"\)/);
  give([section([field({ whileRunning: true })])], /the field "rate"\): whileRunning must be a text, or left out \(got true\)/);
  give([section(["a field"])], /^the module "desk": the settings section "desk": fields\[0\] must be an object with a key, a label, a type and a default \(got "a field"\)$/);
  assert.deepEqual(snapshot(registry, handed), fresh());

  // Each type of field: what the field itself refuses is refused here, and what it takes is registered.
  const of = (type: Field["type"], extra: Record<string, unknown>): Field => ({ key: "f", label: "F", type, default: undefined, ...extra }) as unknown as Field;
  const notTaken = (type: string): RegExp => new RegExp(`^the module "desk-1": the settings section "desk-1": fields\\[0\\]: the default of "f"(?:\\[\\d+\\])? is not what the field takes \\(type ${type}\\) \\(got `);
  const refused: [Field, RegExp][] = [
    [of("boolean", { default: "yes" }), notTaken("boolean")],
    [of("number", { default: Number.NaN }), notTaken("number")],
    [of("number", { default: 5, min: 1, max: 4 }), notTaken("number from 1 to 4")],
    [of("number", { default: Number.POSITIVE_INFINITY }), notTaken("number")],
    [of("string", { default: " " }), notTaken("string")],
    [of("string", { default: "c", options: ["a", "b"] }), notTaken("string")],
    [of("string[]", { default: ["a", ""] }), notTaken("string\\[\\]")],
    [of("string[]", { default: ["a", 3] }), notTaken("string\\[\\]")],
    [of("string[]", { default: ["a", "c"], options: ["a", "b"] }), notTaken("string\\[\\]")],
    [of("string[]", { default: [], minItems: 1 }), notTaken("string\\[\\]")],
    [of("string[]", { default: ["a", "b", "c"], maxItems: 2 }), notTaken("string\\[\\]")],
    [of("integer[]", { default: [1, 2.5] }), notTaken("integer\\[\\]")],
    [of("integer[]", { default: [1, 99], max: 10 }), notTaken("integer\\[\\] up to 10")],
    [of("integer[]", { default: "1, x" }), notTaken("integer\\[\\]")],
    [of("integer[]", { default: 7 }), notTaken("integer\\[\\]")],
    // A list is JSON: there a number is a number, and the digits of a text are a text.
    [of("integer[]", { default: [1, "2"] }), notTaken("integer\\[\\]")],
  ];
  for (const [one, message] of refused) configError(() => registry.register({ id: "desk-1", title: "Desk", settings: [section([one], { id: "desk-1" })] }), message);
  assert.deepEqual(snapshot(registry, handed), fresh());
  const right: Field[] = [
    of("boolean", { default: false }),
    of("number", { default: 0.5 }),
    of("string", { default: "any text" }),
    of("string", { default: "a", options: ["a", "b"] }),
    // A list comes as a list, or as the one text a form sends (D73).
    of("string[]", { default: ["a", "b"], minItems: 1, maxItems: 3 }),
    of("string[]", { default: "a, b" }),
    of("integer[]", { default: [0, 10, 1440], min: 0, max: 1440 }),
    of("integer[]", { default: "2, 10" }),
  ];
  right.forEach((one, at) => {
    registry.register({ id: `desk-${at}`, title: "Desk", settings: [section([one], { id: `desk-${at}`, validate: () => undefined })] });
  });
  assert.deepEqual(registry.list().map((one) => one.id), right.map((_, at) => `desk-${at}`));
  assert.deepEqual(
    handed.settings.map((one) => one.id),
    right.map((_, at) => `desk-${at}`),
  );
});

test("11. moduleApi(): each function is that of foundation; Refusal and ConfigError are the classes", () => {
  const api = moduleApi();
  assert.equal(api.query, core.query);
  assert.equal(api.queryOne, core.queryOne);
  assert.equal(api.addEvent, core.addEvent);
  assert.equal(api.now, core.now);
  assert.equal(api.iso, core.iso);
  assert.equal(api.toRelative, core.toRelative);
  assert.equal(api.html, html);
  assert.equal(api.raw, raw);
  assert.equal(api.pathUrl, pathUrl);
  assert.equal(api.Refusal, core.Refusal);
  assert.equal(api.ConfigError, core.ConfigError);
  assert.ok(new api.Refusal(409, "no") instanceof core.Refusal);
  assert.ok(new api.ConfigError("wrong") instanceof core.ConfigError);
  // It has no way to write a row by hand (D66): what changes the ledger is not among its members.
  assert.deepEqual(Object.keys(api).sort(), ["ConfigError", "Refusal", "addEvent", "html", "iso", "now", "pathUrl", "query", "queryOne", "raw", "toRelative"]);
  // A new object each time: what one module does to what it was given does not reach another.
  const other = moduleApi();
  assert.notEqual(api, other);
  assert.equal(other.query, core.query);
});
