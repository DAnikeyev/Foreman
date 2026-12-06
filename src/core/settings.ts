// What the operator changes while the company runs: one row of the ledger a section, its fields as JSON.
// The company file says how the company is built and holds none of these (company.ts), so each setting
// has one home. A section with no row has its defaults; a row holds what was written to it, and only that.
import { isRecord, shown } from "./config.ts";
import { now } from "./clock.ts";
import { addEvent } from "./events.ts";
import { ConfigError, Refusal } from "./errors.ts";
import { checkField, checkSections, fieldOf, isLeftOut } from "./fields.ts";
import { execute, queryOne, tx } from "./ledger.ts";
import type { Ctx, FieldDef, Ledger, Settings, SettingsSection } from "./types.ts";

const UPSERT = "INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt";

/** What a section keeps in the ledger. `fields` is null when a row is there and holds no JSON object. */
function kept(ledger: Ledger, id: string): { there: boolean; fields: Record<string, unknown> | null } {
  const row = queryOne(ledger, "SELECT value FROM settings WHERE key = ?", [id]);
  if (row === undefined) return { there: false, fields: null };
  let value: unknown;
  try {
    value = JSON.parse(String(row.value));
  } catch {
    value = undefined;
  }
  return { there: true, fields: isRecord(value) ? value : null };
}

function defaultsOf(section: SettingsSection): Record<string, unknown> {
  return Object.fromEntries(section.fields.map((field) => [field.key, field.default]));
}

/** The command that writes a section again, as a message names it when a stored value is wrong. */
function again(section: SettingsSection, patch: Record<string, unknown>): string {
  return `settings set ${section.id} '${JSON.stringify(patch)}'`;
}

/** A value the ledger kept, checked as a write would have checked it. The message says how to change it. */
function storedValue(section: SettingsSection, field: FieldDef, value: unknown): unknown {
  try {
    return checkField(field, value, `the stored setting ${section.id}.${field.key}`);
  } catch (error) {
    // The message of the field says what is wrong. This says what to run to right it.
    if (error instanceof ConfigError) throw new ConfigError(`${error.message}. Change it with "${again(section, { [field.key]: field.default })}"`);
    throw error;
  }
}

/** The settings in force: every section over its defaults. The stored fields are checked as at a write; no `validate` of a section is run (§6.23). Throws ConfigError for a stored value that is wrong. */
export function readSettings(ledger: Ledger, sections: SettingsSection[]): Settings {
  checkSections(sections);
  const settings: Settings = {};
  for (const section of sections) {
    const { there, fields } = kept(ledger, section.id);
    if (there && fields === null) {
      throw new ConfigError(`the stored setting ${section.id} is not a JSON object. Write the section again with "${again(section, defaultsOf(section))}"`);
    }
    const stored = fields ?? {};
    const values: Record<string, unknown> = {};
    for (const field of section.fields) {
      values[field.key] = field.key in stored ? storedValue(section, field, stored[field.key]) : checkField(field, field.default, `the stored setting ${section.id}.${field.key}`);
    }
    const known = section.fields.map((field) => field.key);
    for (const key of Object.keys(stored)) {
      if (known.includes(key)) continue;
      // A field of a definition that is gone. The values in force write the section again without it.
      throw new ConfigError(
        `the stored setting ${section.id}.${key} is a field nobody knows: the fields are ${known.join(", ") || "none"}. Write the section again with "${again(section, values)}" and it is forgotten`,
      );
    }
    settings[section.id] = values;
  }
  return settings;
}

/** Changes fields of one section; the others stay. The fields are checked, then the section's `validate` is run, before anything is written. One transaction and one event (`settings.changed`). Throws ConfigError, and Refusal (404) for a section nobody defined. */
export function changeSettings(ctx: Ctx, sections: SettingsSection[], sectionId: string, patch: Record<string, unknown>): Settings {
  checkSections(sections);
  const section = sections.find((one) => one.id === sectionId);
  if (section === undefined) {
    throw new Refusal(404, `no settings section "${sectionId}": the sections are ${sections.map((one) => one.id).join(", ") || "none"}`);
  }
  const where = `settings ${sectionId}`;
  if (!isRecord(patch)) throw new ConfigError(`${where}: must be a JSON object of its fields (got ${shown(patch)})`);

  // A field left out changes nothing: not given, or a list that came as an empty text.
  const given: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const field = fieldOf(section, key, where);
    if (isLeftOut(field, value)) continue;
    given[key] = checkField(field, value, `${where}.${key}`);
  }
  const row = kept(ctx.ledger, sectionId);
  // Nothing given and a row that can be read: there is nothing to write, and no event to say so.
  if (Object.keys(given).length === 0 && !(row.there && row.fields === null)) return readSettings(ctx.ledger, sections);

  // What a change cannot use, it replaces: a row that is no JSON object, and fields nobody knows any more.
  const known = new Set(section.fields.map((field) => field.key));
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row.fields ?? {})) {
    if (known.has(key)) next[key] = value;
  }
  Object.assign(next, given);
  const values: Record<string, unknown> = {};
  for (const field of section.fields) {
    values[field.key] = field.key in next ? storedValue(section, field, next[field.key]) : field.default;
  }
  section.validate?.(values);

  const at = now(ctx);
  return tx(ctx.ledger, () => {
    execute(ctx.ledger, UPSERT, [sectionId, JSON.stringify(next), at]);
    addEvent(ctx.ledger, { at, kind: "settings.changed", message: `settings changed: ${sectionId}`, data: { section: sectionId } });
    return readSettings(ctx.ledger, sections);
  });
}
