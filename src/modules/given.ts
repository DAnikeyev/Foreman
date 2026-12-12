// What a module hands to the registries of other areas (§6.15): a settings section, a timer, a
// step, a validator, a report handler, a transport and hooks. Each of those registries refuses what
// is wrong when it is given; here the same is refused a moment sooner, with the module named, and
// before anything of the module was kept anywhere. A timer writes a row when it is registered, and
// a section is read at every ask of the page: neither should be found wrong after the fact.

import { ConfigError, isRecord } from "../core/index.ts";
import type { FieldDef } from "../core/index.ts";
import { QUEUE_SETTINGS } from "../jobs/index.ts";
import { createBridgeTransport, transportSettings, WORKER_SETTINGS } from "../transports/index.ts";
import { readSpec } from "../timers/index.ts";
import { isSaying, refuse } from "./checks.ts";

/** The sections of the kernel, in the order of §6.23: a module's section never takes one of their ids, for each would read one row of the ledger and come to say two things of it. */
export const KERNEL_SECTION_IDS: readonly string[] = [transportSettings(() => true).id, QUEUE_SETTINGS.id, WORKER_SETTINGS.id];
/** The transport that is built in: its id is the kernel's, as every other transport's is its own. */
export const KERNEL_TRANSPORT: string = createBridgeTransport().id;

/** The id of a timer (§6.4.1): a module's is "{module id}:{name}". */
const TIMER_ID = /^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$/;
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const ID = /^[a-z][a-z0-9-]*$/;
const SECTION_ID = /^[a-z][a-z0-9-]*$/;
const FIELD_KEY = /^[a-z][A-Za-z0-9]*$/;
const TYPES = ["boolean", "integer", "number", "string", "string[]", "integer[]"] as const;
const NUMBERS = ["min", "max", "minItems", "maxItems"] as const;
export const HOOK_NAMES = ["runStarted", "stageStarted", "stageEnded", "runEnded"] as const;
/** A number as a text gives it. */
const DIGITS = /^[+-]?\d+$/;

/**
 * The name a module gives its own timer or step: "{module id}:{name}" (§6.4.1, §6.3.11). The kernel
 * uses `routine` and `role:{roleId}`, and each module is a world of its own: under its id a module
 * can take nobody's name, and nobody can take its.
 */
function ownName(id: unknown, module: string, what: string): string {
  if (typeof id !== "string" || !TIMER_ID.test(id)) return refuse(`the module "${module}": ${what} id must match ^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$`, id);
  const name = id.slice(module.length + 1);
  if (!id.startsWith(`${module}:`) || !NAME.test(name)) {
    throw new ConfigError(`the module "${module}": the ${what} "${id}" is not registered: a module's ${what} is named "{module id}:{name}", as "${module}:name"`);
  }
  return id;
}

/** What one number of a field must lie between, as a message says it. */
function between(least: number | undefined, most: number | undefined): string {
  if (least !== undefined && most !== undefined) return ` from ${least} to ${most}`;
  return least !== undefined ? ` from ${least} up` : most !== undefined ? ` up to ${most}` : "";
}

/**
 * Whether the default of a field is what the field takes. The rule is foundation's (§7.1), read at
 * every ask of the settings: a default that breaks it would be found only when the page is asked,
 * and would then close it. It is repeated here because foundation's index does not export it.
 */
function defaultFits(field: FieldDef, place: string): void {
  const where = `${place}: the default of "${field.key}"`;
  const taken = `is not what the field takes (type ${field.type}${between(field.min, field.max)})`;
  const within = (n: number): boolean => (field.min === undefined || n >= field.min) && (field.max === undefined || n <= field.max);
  const text = (one: unknown): boolean => isSaying(one) && (field.options === undefined || field.options.includes(one));
  const whole = (one: unknown): boolean => typeof one === "number" && Number.isInteger(one) && within(one);
  const value = field.default;
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean" ? undefined : refuse(`${where} ${taken}`, value);
    case "integer":
      return whole(value) ? undefined : refuse(`${where} ${taken}`, value);
    case "number":
      return typeof value === "number" && Number.isFinite(value) && within(value) ? undefined : refuse(`${where} ${taken}`, value);
    case "string":
      return text(value) ? undefined : refuse(`${where} ${taken}`, value);
    default: {
      // A list comes as a list, or as the one text a form sends.
      const items = typeof value === "string" ? value.split(/[\s,]+/).filter((item) => item !== "") : Array.isArray(value) ? value : undefined;
      if (items === undefined || items.length < (field.minItems ?? 0) || items.length > (field.maxItems ?? Infinity)) return refuse(`${where} ${taken}`, value);
      // A text gives a number as its digits. A list is JSON, and there a number is a number.
      const fits = (item: unknown, at: number): void => {
        if (field.type === "string[]") {
          if (!text(item)) refuse(`${where}[${at}] ${taken}`, item);
        } else if (!whole(typeof value === "string" && typeof item === "string" && DIGITS.test(item) ? Number(item) : item)) refuse(`${where}[${at}] ${taken}`, item);
      };
      items.forEach(fits);
    }
  }
}

/** A settings section of a module (§6.23). Gives its id, by which a second one is refused. */
export function checkSettings(section: unknown, module: string): string {
  if (!isRecord(section)) return refuse(`the module "${module}": a settings section must be an object with an id, a title and its fields`, section);
  if (typeof section.id !== "string" || !SECTION_ID.test(section.id)) return refuse(`the module "${module}": a settings section id must match ^[a-z][a-z0-9-]*$`, section.id);
  const said = `the module "${module}": the settings section "${section.id}"`;
  if (KERNEL_SECTION_IDS.includes(section.id)) {
    throw new ConfigError(`${said} is one of the kernel's sections (${KERNEL_SECTION_IDS.join(", ")}): a module's section has an id of its own`);
  }
  if (!isSaying(section.title)) return refuse(`${said}: title must be a non-empty text`, section.title);
  if (!Array.isArray(section.fields)) return refuse(`${said}: fields must be an array of { key, label, type, default }`, section.fields);
  const keys = new Set<string>();
  section.fields.forEach((given: unknown, at: number) => {
    const place = `${said}: fields[${at}]`;
    if (!isRecord(given)) return refuse(`${place} must be an object with a key, a label, a type and a default`, given);
    if (typeof given.key !== "string" || !FIELD_KEY.test(given.key)) return refuse(`${place}: key must match ^[a-z][A-Za-z0-9]*$`, given.key);
    const named = `${place} (the field "${given.key}")`;
    // Two fields of one key would write one field of the row, and come to say two things of it.
    if (keys.has(given.key)) throw new ConfigError(`${named} is in the section twice`);
    keys.add(given.key);
    if (!TYPES.includes(given.type as (typeof TYPES)[number])) return refuse(`${named}: type must be one of ${TYPES.join(", ")}`, given.type);
    if (!isSaying(given.label)) return refuse(`${named}: label must be a non-empty text`, given.label);
    if (given.default === undefined) return refuse(`${named}: the default is needed, for a field that was never written has it`, undefined);
    for (const name of NUMBERS) {
      const limit = given[name];
      if (limit !== undefined && (typeof limit !== "number" || !Number.isFinite(limit))) return refuse(`${named}: ${name} must be a number`, limit);
    }
    if (given.options !== undefined && !(Array.isArray(given.options) && given.options.every(isSaying))) return refuse(`${named}: options must be an array of texts`, given.options);
    // A sentence that is no text would be shown on the page as it stood.
    if (given.whileRunning !== undefined && !isSaying(given.whileRunning)) return refuse(`${named}: whileRunning must be a text, or left out`, given.whileRunning);
    defaultFits(given as unknown as FieldDef, place);
  });
  if (section.validate !== undefined && typeof section.validate !== "function") return refuse(`${said}: validate must be a function, or left out`, section.validate);
  return section.id;
}

/** A timer of a module (§6.4.1): named under the module's id, with a spec the timers read. Gives its id. */
export function checkTimer(definition: unknown, module: string): string {
  if (!isRecord(definition)) return refuse(`the module "${module}": a timer must be an object with an id, a title, a spec and a fire`, definition);
  const id = ownName(definition.id, module, "timer");
  const said = `the module "${module}": the timer "${id}"`;
  if (!isSaying(definition.title)) return refuse(`${said}: title must be a non-empty text`, definition.title);
  if (typeof definition.fire !== "function") return refuse(`${said}: fire must be a function`, definition.fire);
  readSpec(definition.spec, said);
  return id;
}

/** A step of a module (§6.3.11): named under the module's id, with its effect. Gives its id. */
export function checkStep(definition: unknown, module: string): string {
  if (!isRecord(definition)) return refuse(`the module "${module}": a step must be an object with an id, a title, an effect and a run`, definition);
  const id = ownName(definition.id, module, "step");
  const said = `the module "${module}": the step "${id}"`;
  if (!isSaying(definition.title)) return refuse(`${said}: title must be a non-empty text`, definition.title);
  if (definition.effect !== "internal" && definition.effect !== "external") return refuse(`${said}: effect must be "internal" or "external"`, definition.effect);
  if (typeof definition.run !== "function") return refuse(`${said}: run must be a function`, definition.run);
  return id;
}

/** The validators of a module: one a role (§6.8). A role may be given the validator that stands over an earlier one's, so the same role is not refused. */
export function checkValidators(validators: readonly unknown[], module: string): void {
  validators.forEach((given, at) => {
    const where = `the module "${module}": validators[${at}]`;
    if (!isRecord(given)) return refuse(`${where} must be an object with a role and a validate`, given);
    if (!isSaying(given.role)) return refuse(`${where}: role must be the id of a role`, given.role);
    if (typeof given.validate !== "function") return refuse(`${where}: validate must be a function`, given.validate);
  });
}

/** The report handlers of a module (§6.9). Gives their headings, as the registry of the roles keeps them: one heading, one handler, in any case. */
export function checkReportHandlers(handlers: readonly unknown[], module: string): string[] {
  return handlers.map((given, at) => {
    const where = `the module "${module}": reportHandlers[${at}]`;
    if (!isRecord(given)) return refuse(`${where} must be an object with a heading and a handle`, given);
    if (!isSaying(given.heading)) return refuse(`${where}: heading must be the text of an ATX heading`, given.heading);
    if (typeof given.handle !== "function") return refuse(`${where}: handle must be a function`, given.handle);
    return given.heading.trim().toLowerCase();
  });
}

/** A transport of a module: for a transport that is code (D56). Gives its id. */
export function checkTransport(definition: unknown, module: string): string {
  if (!isRecord(definition)) return refuse(`the module "${module}": a transport must be an object with an id, a title and a start`, definition);
  if (typeof definition.id !== "string" || !ID.test(definition.id)) return refuse(`the module "${module}": a transport id must match ^[a-z][a-z0-9-]*$`, definition.id);
  const said = `the module "${module}": the transport "${definition.id}"`;
  if (definition.id === KERNEL_TRANSPORT) throw new ConfigError(`${said} is not registered: "${KERNEL_TRANSPORT}" is the transport the kernel builds in`);
  if (!isSaying(definition.title)) return refuse(`${said}: title must be a non-empty text`, definition.title);
  if (typeof definition.start !== "function") return refuse(`${said}: start must be a function`, definition.start);
  return definition.id;
}

/** The hooks of a module (§6.3.12): the four moments, each a function when it is given. A member of another name would wait for ever to be called, so it is refused here, where the module is named. */
export function checkHooks(hooks: unknown, module: string): void {
  const where = `the module "${module}": hooks`;
  if (!isRecord(hooks)) return refuse(`${where} must be an object whose members are runStarted, stageStarted, stageEnded and runEnded`, hooks);
  for (const name of Object.keys(hooks)) {
    if (!(HOOK_NAMES as readonly string[]).includes(name)) {
      throw new ConfigError(`${where}: there is no moment "${name}" at which hooks are called: the moments are ${HOOK_NAMES.slice(0, -1).join(", ")} and ${HOOK_NAMES.at(-1)}`);
    }
  }
  for (const name of HOOK_NAMES) {
    if (hooks[name] !== undefined && typeof hooks[name] !== "function") return refuse(`${where}: ${name} must be a function, or left out`, hooks[name]);
  }
}
