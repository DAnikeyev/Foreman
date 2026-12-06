// The rules of a timer's spec (§6.4.1) and of its next moment (§6.4.2). A spec is read from JSON here
// and nowhere else, so what reaches the table is whole; and a one-shot's moment is read into one
// instant, so the ledger, the page and the next moment speak of the same one in every zone.
import { ConfigError, iso, isRecord } from "../core/index.ts";
import type { TimerSpec } from "./types.ts";

type Kind = TimerSpec["kind"];

const KINDS: readonly Kind[] = ["interval", "daily", "weekly", "one-shot"];
const FIELDS = ["kind", "everyMinutes", "time", "weekday", "at"];
/** Of each kind: the fields it keeps, and a whole spec of it, as a message says what to give. */
const OF_KIND: Record<Kind, { fields: readonly string[]; shape: string }> = {
  interval: { fields: ["everyMinutes"], shape: '{ "kind": "interval", "everyMinutes": 120 }' },
  daily: { fields: ["time"], shape: '{ "kind": "daily", "time": "09:00" }' },
  weekly: { fields: ["time", "weekday"], shape: '{ "kind": "weekly", "time": "09:00", "weekday": 1 }' },
  "one-shot": { fields: ["at"], shape: '{ "kind": "one-shot", "at": "2026-05-01T09:00:00" }' },
};
const EVERY_SHAPE = KINDS.map((kind) => OF_KIND[kind].shape).join(", ");

const MIN_EVERY_MINUTES = 15;
const MAX_EVERY_MINUTES = 30 * 24 * 60;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * An ISO 8601 moment as this kernel reads one: a date, `T`, a time to the minute, seconds and
 * fractions when they are given, and a zone or none. A date alone is not a moment, and a space is
 * not `T`: every engine reads this alike.
 */
const MOMENT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})?$/;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * A value as a message shows it: the JSON of it, so that a text is seen to be a text. The same lines
 * as core's `shown`, which core's index does not export, and an area reaches core only through its
 * index: a copy until it is exported.
 */
export function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function leap(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * The instant of an ISO 8601 moment, or null when the text is not one. Without a zone it is the
 * machine's local time. The moment is made with the calendar setters and not with `Date.UTC`: that
 * one takes a year under 100 as one of the 1900s.
 */
export function momentOf(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const match = MOMENT.exec(text);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? 0);
  // The fraction is cut to the millisecond, never rounded: a moment that was given is not moved.
  const ms = Number((match[7] ?? "").padEnd(3, "0").slice(0, 3));
  const zone = match[8];
  const days = month === 2 && leap(year) ? 29 : MONTH_DAYS[month - 1];
  if (days === undefined || day < 1 || day > days || hour > 23 || minute > 59 || second > 59) return null;
  if (zone === undefined) {
    // The local time of a day on which that time is not there is moved by the zone: an hour on, that day.
    const local = new Date(0);
    local.setFullYear(year, month - 1, day);
    local.setHours(hour, minute, second, ms);
    return local.getTime();
  }
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(hour, minute, second, ms);
  let at = utc.getTime();
  if (zone !== "Z") {
    const hours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(4, 6));
    if (hours > 23 || minutes > 59) return null;
    at -= (zone.startsWith("-") ? -1 : 1) * (hours * 60 + minutes) * 60_000;
  }
  return at;
}

function whole(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function clockTime(where: string, value: unknown): string {
  if (typeof value !== "string" || !CLOCK.test(value)) {
    throw new ConfigError(`${where}: time must be "HH:MM", from 00:00 to 23:59 (got ${shown(value)})`);
  }
  return value;
}

function isKind(value: unknown): value is Kind {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value);
}

/** Reads a spec from JSON. A field the kind does not use, and a field nobody uses, are refused. The `at` of a one-shot comes back as one instant (`iso`). Throws ConfigError. */
export function readSpec(value: unknown, where: string): TimerSpec {
  if (!isRecord(value)) {
    throw new ConfigError(`${where}: the spec must be an object with a "kind" (got ${shown(value)}): give one of ${EVERY_SHAPE}`);
  }
  for (const key of Object.keys(value)) {
    if (!FIELDS.includes(key)) throw new ConfigError(`${where}: unknown field "${key}": the fields are ${FIELDS.join(", ")}`);
  }
  const kind = value.kind;
  if (kind === undefined) throw new ConfigError(`${where}: kind is needed`);
  if (!isKind(kind)) {
    throw new ConfigError(`${where}: kind must be "interval", "daily", "weekly" or "one-shot" (got ${shown(kind)}): give one of ${EVERY_SHAPE}`);
  }
  const { fields, shape } = OF_KIND[kind];
  // The article of the kind's name, so that the message reads right: "an interval timer".
  const a = kind === "interval" ? "an" : "a";
  for (const key of FIELDS) {
    // A field left out is `undefined`; a `null` is given, and is wrong.
    if (key !== "kind" && !fields.includes(key) && value[key] !== undefined) {
      throw new ConfigError(`${where}: ${key} is not used by ${a} ${kind} timer: give ${shape}`);
    }
  }
  const given = (key: string): unknown => {
    if (value[key] === undefined) throw new ConfigError(`${where}: ${key} is needed`);
    return value[key];
  };
  switch (kind) {
    case "interval": {
      const everyMinutes = given("everyMinutes");
      if (!whole(everyMinutes) || everyMinutes < MIN_EVERY_MINUTES || everyMinutes > MAX_EVERY_MINUTES) {
        throw new ConfigError(
          `${where}: everyMinutes must be a whole number from ${MIN_EVERY_MINUTES} to ${MAX_EVERY_MINUTES}, a quarter of an hour to 30 days (got ${shown(everyMinutes)})`,
        );
      }
      return { kind, everyMinutes };
    }
    case "daily":
      return { kind, time: clockTime(where, given("time")) };
    case "weekly": {
      const weekday = given("weekday");
      if (!whole(weekday) || weekday < 0 || weekday > 6) {
        throw new ConfigError(`${where}: weekday must be a whole number from 0 to 6, with Sunday = 0 (got ${shown(weekday)})`);
      }
      return { kind, time: clockTime(where, given("time")), weekday };
    }
    default: {
      const text = given("at");
      const at = momentOf(text);
      if (at === null) {
        throw new ConfigError(`${where}: at must be an ISO 8601 moment, as "2026-05-01T09:00:00" or with a zone (got ${shown(text)})`);
      }
      return { kind, at: iso(at) };
    }
  }
}

/** Local time `HH:MM` on the day of `from`, or that many days after it: from the calendar of the machine's zone, never from a count of hours. */
function localOn(from: number, daysLater: number, time: string): number {
  const date = new Date(from);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysLater, Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0).getTime();
}

/** §6.4.2: the first moment after `after`. Null for a one-shot whose moment is not ahead. */
export function nextAt(spec: TimerSpec, after: number): number | null {
  // Read again, so that a spec made in code and wrong is refused by its field, and not made into a moment.
  const checked = readSpec(spec, "the spec");
  switch (checked.kind) {
    case "interval":
      return after + checked.everyMinutes * 60_000;
    case "daily": {
      const today = localOn(after, 0, checked.time);
      return today > after ? today : localOn(after, 1, checked.time);
    }
    case "weekly": {
      // The days from here to the weekday wanted: none when it is today and the time is still ahead.
      const ahead = (checked.weekday - new Date(after).getDay() + 7) % 7;
      const days = ahead === 0 && localOn(after, 0, checked.time) <= after ? 7 : ahead;
      return localOn(after, days, checked.time);
    }
    default: {
      const at = momentOf(checked.at);
      return at !== null && at > after ? at : null;
    }
  }
}

/** The spec in words, as the event log and the page show it. */
export function describeSpec(spec: TimerSpec): string {
  const checked = readSpec(spec, "the spec");
  switch (checked.kind) {
    case "interval":
      return `every ${checked.everyMinutes} min`;
    case "daily":
      return `daily at ${checked.time}`;
    case "weekly":
      return `weekly on ${WEEKDAYS[checked.weekday]} at ${checked.time}`;
    default:
      return `at ${checked.at}`;
  }
}
