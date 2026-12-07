// The rule of one field of a settings section. It is applied at both ends of a value: when the
// operator writes it (changeSettings) and when the ledger gives it back (readSettings). The same rule,
// so that a value changed by hand in the ledger is refused by a message that names it.
import { shown } from "./config.ts";
import { ConfigError } from "./errors.ts";
import type { FieldDef, SettingsSection } from "./types.ts";

const SECTION_ID = /^[a-z][a-z0-9-]*$/;
const FIELD_KEY = /^[a-z][A-Za-z0-9]*$/;
const WHOLE_TEXT = /^[+-]?\d+$/;

function between(least: number | undefined, most: number | undefined): string {
  if (least !== undefined && most !== undefined) return ` from ${least} to ${most}`;
  if (least !== undefined) return ` from ${least} up`;
  if (most !== undefined) return ` up to ${most}`;
  return "";
}

function counted(field: FieldDef): string {
  const least = field.minItems;
  const most = field.maxItems;
  if (least !== undefined && most !== undefined) return ` ${least} to ${most}`;
  if (least !== undefined) return ` at least ${least}`;
  if (most !== undefined) return ` at most ${most}`;
  return "";
}

function textShape(field: FieldDef): string {
  return field.options === undefined ? "a non-empty text" : `one of ${field.options.join(", ")}`;
}

/** What one item of a list must be. */
function itemShape(field: FieldDef): string {
  return field.type === "integer[]" ? `a whole number${between(field.min, field.max)}` : textShape(field);
}

/** What a field must be, in the words of the message that refuses what it is not. */
function shape(field: FieldDef): string {
  const list = (item: string): string => `a list of${counted(field)} ${item}`;
  switch (field.type) {
    case "boolean":
      return "true or false";
    case "integer":
      return `a whole number${between(field.min, field.max)}`;
    case "number":
      return `a number${between(field.min, field.max)}`;
    case "string":
      return textShape(field);
    case "integer[]": {
      const range = between(field.min, field.max);
      return `${list("whole numbers")}${range === "" ? "" : `, each${range}`}`;
    }
    default: {
      const options = field.options === undefined ? "" : `, each one of ${field.options.join(", ")}`;
      return `${list("texts")}${options}`;
    }
  }
}

function refuse(where: string, what: string, got: unknown): never {
  throw new ConfigError(`${where}: must be ${what} (got ${shown(got)})`);
}

function within(field: FieldDef, value: number): boolean {
  return (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
}

function isWhole(field: FieldDef, value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && within(field, value);
}

function isText(field: FieldDef, value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "" && (field.options === undefined || field.options.includes(value));
}

/** The items of a list as one text gives them: separated by commas and blanks. */
function itemsOf(text: string): string[] {
  return text.split(/[\s,]+/).filter((item) => item !== "");
}

/** A field of a list given as a text that names no item was empty in its form: it is left out. */
export function isLeftOut(field: FieldDef, value: unknown): boolean {
  if (value === undefined) return true;
  return field.type.endsWith("[]") && typeof value === "string" && itemsOf(value).length === 0;
}

/** The field of a section by its key. Throws ConfigError for a key nobody defined. */
export function fieldOf(section: SettingsSection, key: string, where: string): FieldDef {
  const field = section.fields.find((one) => one.key === key);
  if (field === undefined) {
    throw new ConfigError(`${where}: unknown field "${key}": the fields are ${section.fields.map((one) => one.key).join(", ") || "none"}`);
  }
  return field;
}

function checkList(field: FieldDef, value: unknown, where: string): unknown[] {
  let fromText = false;
  let items: unknown[];
  if (typeof value === "string") {
    fromText = true;
    items = itemsOf(value);
  } else if (Array.isArray(value)) {
    items = value;
  } else {
    return refuse(where, shape(field), value);
  }
  if (items.length < (field.minItems ?? 0) || items.length > (field.maxItems ?? Infinity)) refuse(where, shape(field), value);
  return items.map((item, index) => {
    const at = `${where}[${index}]`;
    if (field.type !== "integer[]") return isText(field, item) ? item : refuse(at, itemShape(field), item);
    // A text gives a number as its digits. A list is JSON, and there a number is a number.
    const number = fromText && typeof item === "string" && WHOLE_TEXT.test(item) ? Number(item) : item;
    return isWhole(field, number) ? number : refuse(at, itemShape(field), number);
  });
}

/** Checks a value as the field wants it, and gives it back in the shape the ledger keeps. Throws ConfigError, naming `where` and what to give. */
export function checkField(field: FieldDef, value: unknown, where: string): unknown {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean" ? value : refuse(where, shape(field), value);
    case "integer":
      return isWhole(field, value) ? value : refuse(where, shape(field), value);
    case "number":
      return typeof value === "number" && Number.isFinite(value) && within(field, value) ? value : refuse(where, shape(field), value);
    case "string":
      return isText(field, value) ? value : refuse(where, shape(field), value);
    default:
      return checkList(field, value, where);
  }
}

/** The sections as a list gives them: an id of the right shape and once, a key of the right shape and once in its section, and a default that fits its own field. Throws ConfigError. */
export function checkSections(sections: readonly SettingsSection[]): void {
  const ids = new Set<string>();
  for (const section of sections) {
    if (!SECTION_ID.test(section.id)) throw new ConfigError(`settings section "${section.id}": the id must match ^[a-z][a-z0-9-]*$`);
    // Two sections of one id would read one row of the ledger, and come to say two things of it.
    if (ids.has(section.id)) throw new ConfigError(`settings section "${section.id}" is defined twice: each setting has one section`);
    ids.add(section.id);
    const keys = new Set<string>();
    for (const field of section.fields) {
      if (!FIELD_KEY.test(field.key)) throw new ConfigError(`settings section "${section.id}": the key "${field.key}" must match ^[a-z][A-Za-z0-9]*$`);
      if (keys.has(field.key)) throw new ConfigError(`settings section "${section.id}": the field "${field.key}" is defined twice`);
      keys.add(field.key);
      checkField(field, field.default, `settings section "${section.id}": the default of "${field.key}"`);
    }
  }
}
