// What a row of the route table is inside the area: the row of §6.16 with the function that answers
// it, what that function is given, and how the fields of a body and of a query are read. A body is
// read in full before anything is done: a field nobody reads is refused and never dropped, because a
// name sent by mistake may change what a request means.
import type { Ctx, SettingsSection } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { Timers } from "../timers/index.ts";
import type { WakeWorker, WorkerSteps } from "../transports/index.ts";
import { HttpError } from "./security.ts";
import type { DrawerCard, HttpViews, RouteDef, StateDocument } from "./types.ts";

/** What every handler of the kernel is given. */
export interface KernelRequest {
  ctx: Ctx;
  deps: Deps;
  /** The `{name}` parts of the row's path, by name. */
  params: Record<string, string>;
  query: URLSearchParams;
  /** A JSON object; `{}` for a GET and for an empty body. */
  body: Record<string, unknown>;
}

/** What the server has and a handler needs: the queue, the timers, the views, and what the server says of itself. */
export interface Deps {
  queue: Queue;
  timers: Timers;
  /** Notes the visit of a worker (§6.13): what the two rows that take a job call before they lease. */
  workerSteps: WorkerSteps;
  /** Runs the wake command of the company for a job (§6.12); null when the company gives none. */
  wakeWorker: WakeWorker | null;
  settingsSections: SettingsSection[];
  views: HttpViews;
  /** The cards that draw a drawer, by what they draw. */
  drawers: ReadonlyMap<string, DrawerCard>;
  /** What the server says of itself as of now (§6.19). */
  self(): StateDocument["app"];
  /** The state document, built on this ask, with the main cards rendered. */
  state(): StateDocument;
  /** The kernel's keys and the slices of this ask, with no card rendered: what a drawer is given (§6.15). */
  before(): { state: StateDocument; slices: Readonly<Record<string, unknown>> };
}

/** One line of the route table with what answers it. */
export interface Row extends RouteDef {
  /** The rows the server answers by itself: the stream is held open, and the server stops after it answered. */
  special?: "stream" | "stop";
  /** Answers the body of an ok answer. Throws HttpError, Refusal or ConfigError. */
  handle?(request: KernelRequest): unknown;
}

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. The same lines as core's, which core's index does not export. */
export function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Refuses a field of the body that the row does not read. */
export function only(body: Record<string, unknown>, fields: readonly string[], where: string): void {
  for (const key of Object.keys(body)) {
    if (!fields.includes(key)) throw new HttpError(400, `${where}: unknown field "${key}": the fields are ${fields.join(", ") || "none"}`);
  }
}

/** A field of the body that must be a text. */
export function text(body: Record<string, unknown>, key: string, where: string): string {
  const value = body[key];
  if (typeof value !== "string") throw new HttpError(400, `${where}: ${key} must be text (got ${shown(value)})`);
  return value;
}

/** A field of the body that is a text when it is given and nothing when it is left out. Given as anything else, it is wrong: a left-out field has a default, and a wrong one has none. */
export function mayText(body: Record<string, unknown>, key: string, where: string): string | undefined {
  return body[key] === undefined ? undefined : text(body, key, where);
}

/** A field of the query that must be one of a known few. Left out is undefined; another word is refused, with the words there are. */
export function oneOf<T extends string>(query: URLSearchParams, key: string, known: Record<T, true>): T | undefined {
  const asked = query.get(key);
  if (asked === null) return undefined;
  if (!(asked in known)) throw new HttpError(400, `${key} must be one of ${Object.keys(known).join(", ")} (got ${shown(asked)})`);
  return asked as T;
}

/** A name a worker is known by: never blank, since every job is leased to a name. */
export function worker(body: Record<string, unknown>, where: string): string {
  const name = text(body, "as", where).trim();
  if (name === "") throw new HttpError(400, `${where}: as must be the name of a worker, and not blank: every job is leased to a name`);
  return name;
}

/** A whole number asked for in the query, as `limit=`, `before=` and `days=` are. Left out is undefined; anything but a whole number in the range is refused, with the range to give. */
export function wholeOf(query: URLSearchParams, key: string, range?: { least: number; most?: number }): number | undefined {
  const asked = query.get(key);
  if (asked === null) return undefined;
  const value = /^\d+$/.test(asked) ? Number(asked) : Number.NaN;
  const least = range?.least ?? 0;
  const most = range?.most;
  if (!Number.isInteger(value) || value < least || (most !== undefined && value > most)) {
    const shape = most === undefined ? `a whole number from ${least} up` : `a whole number from ${least} to ${most}`;
    throw new HttpError(400, `${key} must be ${shape} (got ${shown(asked)})`);
  }
  return value;
}

