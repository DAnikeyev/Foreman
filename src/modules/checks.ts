// The shape of a module, and of what it registers that stays in the registry: its cards, its routes,
// its slices and its health checks (§6.15). All of it is read before anything is kept, so a module
// that is refused changes nothing. What is refused here is refused again where it is used (the
// server, §7.10): there it would stop a server that runs, here it names the module at its
// registration. What the module hands to other registries is in given.ts.

import { ConfigError, isRecord } from "../core/index.ts";
import { KERNEL_STATE_KEYS, ROUTES } from "../http/index.ts";
import { HEALTH_CODES } from "../health/index.ts";
import type { Severity } from "../health/index.ts";

/** The id of a module, of a card and of a slice: lower case letters, digits and dashes. */
const ID = /^[a-z][a-z0-9-]*$/;
/** The severities of §6.20. A record of the union: a value the union gains and this lacks is refused by the typecheck. */
const SEVERITIES: Record<Severity, true> = { problem: true, warning: true, info: true };
/** A part of an address as a request names it (§6.16): one word, with nothing in it that splits an address, ends it, or cannot stand in an attribute of the page. */
const URL_PART = /^(?!\.\.?$)[^/\\?#%'"`[\]<>{}\s\x00-\x1f\x7f]+$/;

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

/** Says what is wrong and what was given. Throws ConfigError. */
export function refuse(what: string, got: unknown): never {
  throw new ConfigError(`${what} (got ${shown(got)})`);
}

/** A list of a module: an array when it is given, and nothing when it is left out. A `null` is given, and is not a list. */
export function listOf(module: Record<string, unknown>, field: string, where: string): unknown[] {
  const value = module[field];
  if (value === undefined) return [];
  if (!Array.isArray(value)) return refuse(`${where}: ${field} must be an array, or left out`, value);
  return value;
}

/** Each named member is a function. */
export function functions(object: Record<string, unknown>, names: readonly string[], where: string): void {
  for (const name of names) {
    if (typeof object[name] !== "function") refuse(`${where}: ${name} must be a function`, object[name]);
  }
}

/** A text that says something. */
export function isSaying(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** The module itself: an object, an id of its own, and a title. The id is looked for twice among the registered ids by the registry. Throws ConfigError. */
export function readId(module: unknown): { id: string; title: string } {
  if (!isRecord(module)) return refuse("a module must be an object with an id and a title", module);
  const { id, title } = module;
  if (typeof id !== "string" || !ID.test(id)) return refuse("a module id must match ^[a-z][a-z0-9-]*$", id);
  // The kernel's own modules come in as modules too (§6.15): the name is theirs, so that nobody can stand in for them.
  if (id === "kernel") throw new ConfigError('the module "kernel" is not registered: "kernel" is the name the kernel keeps for its own');
  if (!isSaying(title)) return refuse(`the module "${id}": title must be a non-empty text`, title);
  return { id, title };
}

/** A card: a main card by its id, a drawer card by what it draws (§6.15). */
export function checkCard(card: unknown, where: string): void {
  if (!isRecord(card)) return refuse(`${where}: a card must be an object whose slot is "main" or "drawer"`, card);
  if (card.slot === "drawer") {
    if (typeof card.kind !== "string" || !URL_PART.test(card.kind)) {
      return refuse(`${where}: a drawer card says what it draws, in a kind that is one word of an address, as "job"`, card.kind);
    }
    return functions(card, ["load", "title", "render"], `${where}: the drawer of the kind "${card.kind}"`);
  }
  if (card.slot !== "main") return refuse(`${where}: the slot of a card is "main" or "drawer"`, card.slot);
  if (typeof card.id !== "string" || !ID.test(card.id)) return refuse(`${where}: a card id must match ^[a-z][a-z0-9-]*$`, card.id);
  const said = `${where}: the card "${card.id}"`;
  if (!isSaying(card.title)) return refuse(`${said} has no title`, card.title);
  if (typeof card.order !== "number" || !Number.isFinite(card.order)) return refuse(`${said}: order must be a number, by which the cards are ordered`, card.order);
  functions(card, ["render"], said);
}

/** Whether the parts of a request's path are the parts of a row's path: a `{name}` takes any part that is not empty. */
function namesRow(shape: readonly string[], parts: readonly string[]): boolean {
  return shape.length === parts.length && shape.every((part, at) => (part.startsWith("{") && part.endsWith("}") ? parts[at] !== "" : part === parts[at]));
}

/**
 * Whether a path is an exact one under `/api/`: as a request names it, with no query, no percent,
 * no empty part and no `{name}`. The same rule as the server's (§7.10), and a backslash is refused
 * too: a browser sends it as a slash, so a route written with one would be registered for nothing.
 */
export function isApiPath(path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith("/api/") || /[{}%?#\\]/.test(path)) return false;
  return path.split("/").slice(1).every((part) => part !== "" && part !== "." && part !== "..");
}

/** The kernel's row that already answers this method and this path, written in full or by a `{name}`; undefined when none does. */
export function kernelRow(method: string, path: string): string | undefined {
  const parts = path.split("/").slice(1);
  return ROUTES.find((row) => row.method === method && namesRow(row.path.split("/").slice(1), parts))?.path;
}

/** A route of a module (§6.16): a GET or a POST, an exact path under /api/ that no kernel route uses, and what answers it. */
export function checkRoute(route: unknown, where: string): void {
  if (!isRecord(route)) return refuse(`${where}: a route must be an object with a method, a path and a handle`, route);
  if (route.method !== "GET" && route.method !== "POST") return refuse(`${where}: method must be "GET" or "POST"`, route.method);
  if (!isApiPath(route.path)) {
    return refuse(`${where}: the path is not an exact path under /api/, as a request names it: no query, no percent, no empty part, no dot part and no {name}`, route.path);
  }
  const named = `${where}: the route ${route.method} ${route.path}`;
  const ofKernel = kernelRow(route.method, route.path);
  if (ofKernel !== undefined) throw new ConfigError(`${named} is taken by the kernel's ${ofKernel}: a module's route is a path no kernel route uses`);
  functions(route, ["handle"], named);
}

/** A slice: one key it adds to the state document, that is its own and is not the kernel's (§6.19). */
export function checkSlice(slice: unknown, where: string): void {
  if (!isRecord(slice)) return refuse(`${where}: a slice must be an object with an id and a read`, slice);
  if (typeof slice.id !== "string" || !ID.test(slice.id)) return refuse(`${where}: a slice id must match ^[a-z][a-z0-9-]*$`, slice.id);
  const said = `the slice "${slice.id}"`;
  // The same words as the server's (§7.10): whichever door refuses, the message is one.
  if (KERNEL_STATE_KEYS.includes(slice.id)) {
    throw new ConfigError(`${said} takes a key of the kernel: the keys ${KERNEL_STATE_KEYS.join(", ")} are the kernel's`);
  }
  // Every answer says whether it is ok (§6.16): a slice under that name would make an answer say something else.
  if (slice.id === "ok") throw new ConfigError(`${said} takes the name of the answer's own field: every answer says whether it is ok, so a slice has another name`);
  functions(slice, ["read"], said);
}

/** A health check of a module (§6.15, §6.20): a code of its own, never one of the kernel's. */
export function checkHealthCheck(check: unknown, where: string): void {
  if (!isRecord(check)) return refuse(`${where}: a health check must be an object with a code, a severity and a run`, check);
  if (!isSaying(check.code)) return refuse(`${where}: a health check needs a code, that names its findings`, check.code);
  const said = `${where}: the health check "${check.code}"`;
  // Every code of the table is the kernel's, the three the doctor alone makes with the rest: a module's finding under one of them would read as the kernel's.
  if (HEALTH_CODES.some((one) => one.code === check.code)) {
    throw new ConfigError(`${said} is a code of the kernel: a module's check has a code of its own, as "{module id}.{what}"`);
  }
  if (!SEVERITIES[check.severity as Severity]) return refuse(`${said}: the severity must be "problem", "warning" or "info"`, check.severity);
  functions(check, ["run"], said);
}
