// roles.json: the roles of the company and what each one may do. The kernel knows no role. Every
// role, its charter, what it writes, what it runs and what it was granted comes from this file, which
// is read again at every use (§6.5.1): a change reaches the next task at once, and no job that waits
// changes with it, because its prompt was stored whole when it was queued.
//
// What is wrong is refused by a message that names the role, the field and what to give, before
// anybody waits for it: a placeholder nobody fills, a grant that names no role of the file, a
// transport that is not registered.
import { existsSync, statSync } from "node:fs";
import { ConfigError, inside, isPlainRelative, isRecord, queryOne, readJsonFile, Refusal, samePath } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { JobView, Queue } from "../jobs/index.ts";
import { readSpec } from "../timers/index.ts";
import type { Timers } from "../timers/index.ts";
import type { Role, RoleView, Roles, RoleWrite } from "./types.ts";

/** Where the file is, as a message names it: relative to the root (§6.5.2). */
const FILE = "company/config/roles.json";
/** The fields of a role: ten are needed, and `transport` may be left out (§6.12). */
const FIELDS = ["id", "name", "purpose", "charter", "defaultTask", "writes", "commands", "rules", "manages", "scheduleDefault", "transport"];
const ROLE_ID = /^[a-z][a-z0-9-]{0,39}$/;
/** Where the transports of the company are written, as a message names it: what a role may name as its transport is there, by id. */
const TRANSPORTS = "company/config/transports.json";
/** The transport that is built in and written in no file (§6.12). */
const BRIDGE = "bridge";
/** The id of a transport, as `transports.json` writes one. */
const TRANSPORT_ID = /^[a-z][a-z0-9-]*$/;
/** What stands between angle brackets in a path: a placeholder, or a word nobody fills. */
const BRACKETED = /<([^<>]*)>/g;
const ANY_BRACKETED = /<[^<>]*>/;
/** The placeholders a line of text may never hold: they are filled in a path, and nowhere else. */
const IN_A_LINE = /<(day|job|role|run)>/;
/** The placeholders a path of this file may hold (§6.5.4). `<run>` is refused here, where no run is. */
const IN_A_PATH: readonly string[] = ["day", "job", "role"];
/** The most of each list of a role (§6.5.4, §6.6.7). */
const MOST = { name: 60, purpose: 300, taskLines: 80, writes: 20, commands: 30, rules: 30 } as const;

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. */
export function shown(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function refuse(where: string, what: string, got: unknown): never {
  throw new ConfigError(`${FILE}: ${where}: ${what} (got ${shown(got)})`);
}

/** A text that says something: it is kept trimmed, and it is no longer than `most`. */
function text(where: string, value: unknown, what: string, most?: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "" || (most !== undefined && trimmed.length > most)) return refuse(where, what, value);
  return trimmed;
}

/** One line of text. A placeholder of the paths is refused in it: it is never filled, and nobody should wait for it. */
function plainLine(where: string, value: unknown, what: string, most?: number): string {
  const line = text(where, value, what, most);
  const found = IN_A_LINE.exec(line);
  if (found !== null) {
    throw new ConfigError(`${FILE}: ${where}: ${found[0]} is filled in a path, never in a line of text: name the file in writes or in reads`);
  }
  return line;
}

/** A list of lines of text: none empty, none holding a placeholder, and at most `most`. The lines come back as they were written. */
function lines(where: string, value: unknown, what: string, most?: number): string[] {
  if (!Array.isArray(value)) return refuse(where, what, value);
  if (most !== undefined && value.length > most) throw new ConfigError(`${FILE}: ${where}: ${value.length} lines; the most is ${most}`);
  return value.map((one: unknown, index: number) => {
    const at = `${where}[${index}]`;
    if (typeof one !== "string" || one.trim() === "") return refuse(at, "must be a non-empty text", one);
    const found = IN_A_LINE.exec(one);
    if (found !== null) {
      throw new ConfigError(`${FILE}: ${at}: ${found[0]} is filled in a path, never in a line of text: name the file in writes or in reads`);
    }
    return one;
  });
}

/** A path of a config file (§6.5.2). Here it may hold `<day>`, `<job>` and `<role>`, and no other word between brackets. */
function pathOf(where: string, value: unknown): string {
  if (typeof value !== "string" || !isPlainRelative(value)) {
    return refuse(where, "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive", value);
  }
  for (const match of value.matchAll(BRACKETED)) {
    const word = match[1];
    if (word === "run") throw new ConfigError(`${FILE}: ${where}: <run> stands for a run, and a task has none`);
    if (!IN_A_PATH.includes(word)) {
      throw new ConfigError(`${FILE}: ${where}: "${match[0]}" is not a placeholder: a path may hold <day>, <job> and <role> (got ${shown(value)})`);
    }
  }
  return value;
}

/** The charter is one file, named as it is: no placeholder is ever filled in it. */
function charterPath(where: string, value: unknown): string {
  if (typeof value !== "string" || !isPlainRelative(value) || ANY_BRACKETED.test(value)) {
    return refuse(where, "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive, or null for a role without one", value);
  }
  return value;
}

function readWrites(ctx: Ctx, where: string, value: unknown): RoleWrite[] {
  if (!Array.isArray(value) || value.length === 0) {
    return refuse(where, `must be an array of 1 to ${MOST.writes} entries of { path, shape }, the report first`, value);
  }
  if (value.length > MOST.writes) throw new ConfigError(`${FILE}: ${where}: ${value.length} lines; the most is ${MOST.writes}`);
  const writes = value.map((one: unknown, index: number): RoleWrite => {
    const at = `${where}[${index}]`;
    if (!isRecord(one)) return refuse(at, "must be an object with a path and a shape", one);
    for (const key of Object.keys(one)) {
      if (key !== "path" && key !== "shape") throw new ConfigError(`${FILE}: ${at}: unknown field "${key}": the fields are path, shape`);
    }
    if (one.path === undefined) throw new ConfigError(`${FILE}: ${at}.path is needed`);
    if (one.shape === undefined) throw new ConfigError(`${FILE}: ${at}.shape is needed`);
    const path = pathOf(`${at}.path`, one.path);
    // The standing instructions are the operator's alone (§6.5.7). The queue refuses the path again once it is filled.
    if (samePath(path, ctx.company.paths.instructions)) {
      throw new ConfigError(`${FILE}: ${at}.path: the standing instructions are the operator's: no job writes them`);
    }
    return { path, shape: plainLine(`${at}.shape`, one.shape, "must say in words what the file holds") };
  });
  if (!writes[0].path.includes("<job>")) {
    throw new ConfigError(
      `${FILE}: ${where}[0].path: the first write is the report, and its path must hold <job>, so that two jobs never share a report: give a path such as "company/reports/<role>/<day>-<job>.md" (got ${shown(writes[0].path)})`,
    );
  }
  return writes;
}

/**
 * The ids of the entries of `transports.json`, which with the bridge are what a role may name as its
 * transport (§6.12). The other rules of that file are its own area's: only the ids are read here. A
 * file that is not there is an empty one (§6.5.1). One that is there and holds no `transports` object
 * is refused with the words its own reader uses, for then no id can be known of it: to say "none"
 * would send the operator to roles.json for a fault of transports.json.
 */
function transportIds(ctx: Ctx): string[] {
  const raw = readJsonFile(ctx.paths.transports, TRANSPORTS);
  if (!existsSync(ctx.paths.transports)) return [];
  if (!isRecord(raw) || !isRecord(raw.transports)) {
    throw new ConfigError(
      isRecord(raw) && raw.transports === undefined ? `${TRANSPORTS}: transports is needed` : `${TRANSPORTS}: transports must be an object, one transport an entry and its id the key`,
    );
  }
  return Object.keys(raw.transports);
}

/**
 * The transport a role names for its jobs (§6.12): the bridge, or the id of an entry of
 * `transports.json`. Left out, the one in force serves the role. Throws ConfigError.
 */
function readTransport(known: () => readonly string[], where: string, value: unknown): string {
  if (typeof value !== "string" || !TRANSPORT_ID.test(value)) return refuse(where, `must be "${BRIDGE}" or the id of an entry of ${TRANSPORTS}`, value);
  if (value !== BRIDGE && !known().includes(value)) {
    const ids = known();
    throw new ConfigError(`${FILE}: ${where}: "${value}" is not a transport that is registered: name "${BRIDGE}" or an id of ${TRANSPORTS}, whose ids are ${ids.length === 0 ? "none" : ids.join(", ")}`);
  }
  return value;
}

/** One role, at its place in the file. `ids` has the ids read before it; `known` names the transports a role may name, and is asked only when one is. */
function readRole(ctx: Ctx, entry: unknown, index: number, ids: Set<string>, known: () => readonly string[]): Role {
  const where = `roles[${index}]`;
  if (!isRecord(entry)) return refuse(where, "must be an object with the ten fields of a role", entry);
  for (const key of Object.keys(entry)) {
    if (!FIELDS.includes(key)) throw new ConfigError(`${FILE}: ${where}: unknown field "${key}": the fields are ${FIELDS.join(", ")}`);
  }
  const given = (field: string): unknown => {
    if (entry[field] === undefined) throw new ConfigError(`${FILE}: ${where}.${field} is needed`);
    return entry[field];
  };

  const id = given("id");
  if (typeof id !== "string" || !ROLE_ID.test(id)) return refuse(`${where}.id`, "must be 1 to 40 letters, digits or dashes in lower case, and begin with a letter", id);
  if (ids.has(id)) throw new ConfigError(`${FILE}: ${where}.id: "${id}" is in the file twice`);
  ids.add(id);

  // Every line of text of the file goes through `plainLine` or `lines` (§6.5.4): the name, which is the title of a default task, as much as a rule.
  const name = plainLine(`${where}.name`, given("name"), `must be a text of 1 to ${MOST.name} characters`, MOST.name);
  const purpose = plainLine(`${where}.purpose`, given("purpose"), `must be one line of 1 to ${MOST.purpose} characters`, MOST.purpose);
  if (/[\r\n]/.test(purpose)) return refuse(`${where}.purpose`, `must be one line of 1 to ${MOST.purpose} characters`, given("purpose"));
  const rawCharter = given("charter");
  const charter = rawCharter === null ? null : charterPath(`${where}.charter`, rawCharter);
  const defaultTask = lines(`${where}.defaultTask`, given("defaultTask"), `must be an array of 0 to ${MOST.taskLines} lines: the default task, one line each, none empty`, MOST.taskLines);
  const chars = defaultTask.join("\n").length;
  // The default task is the text of every task that is given none, so it is held to what a text may hold.
  if (chars > ctx.company.limits.taskChars) {
    throw new ConfigError(
      `${FILE}: ${where}.defaultTask: the default task is ${chars} characters in ${defaultTask.length} lines; the most is ${ctx.company.limits.taskChars} characters in ${MOST.taskLines} lines: make it shorter`,
    );
  }
  const writes = readWrites(ctx, `${where}.writes`, given("writes"));
  const commands = lines(`${where}.commands`, given("commands"), `must be an array of 0 to ${MOST.commands} commands, none empty`, MOST.commands);
  const rules = lines(`${where}.rules`, given("rules"), `must be an array of 0 to ${MOST.rules} rules, none empty`, MOST.rules);
  const manages = lines(`${where}.manages`, given("manages"), "must be an array of the ids of roles of this file");
  const scheduleDefault = readSpec(given("scheduleDefault"), `${FILE}: ${where}.scheduleDefault`);
  // The transport the role names is kept as it was written: a role that names none has no such field (§6.12).
  if (entry.transport !== undefined) return { id, name, purpose, charter, defaultTask, writes, commands, rules, manages, scheduleDefault, transport: readTransport(known, `${where}.transport`, entry.transport) };
  return { id, name, purpose, charter, defaultTask, writes, commands, rules, manages, scheduleDefault };
}

/** `manages` names roles of this file: never the role itself, and never one twice (§6.10). */
function checkGrants(roles: Role[]): void {
  const ids = roles.map((role) => role.id);
  const known = new Set(ids);
  roles.forEach((role, index) => {
    const seen = new Set<string>();
    role.manages.forEach((granted, at) => {
      const where = `roles[${index}].manages[${at}]`;
      if (granted === role.id) throw new ConfigError(`${FILE}: ${where}: a role does not manage itself: name other roles of this file`);
      if (seen.has(granted)) throw new ConfigError(`${FILE}: ${where}: "${granted}" is granted twice`);
      seen.add(granted);
      if (!known.has(granted)) throw new ConfigError(`${FILE}: ${where}: there is no role "${granted}" in this file: the roles are ${ids.join(", ")}`);
    });
  });
}

/**
 * Whether a file is there under the root: a file and not a folder, and inside the company folder. It is
 * what a prompt names: the charter of a role, and the report the role wrote last.
 */
export function fileThere(ctx: Ctx, path: string): boolean {
  try {
    return statSync(inside(ctx.root, path)).isFile();
  } catch {
    // Not there, a folder, or a link that leaves the root: to a role it is not there.
    return false;
  }
}

/**
 * The file, read and checked. No file is no role; the rest of the company stands. Throws ConfigError.
 * Only the file is looked at here: whether the charter it names is on the disk is looked at when a
 * prompt is built, as the standing instructions are.
 */
function readRoles(ctx: Ctx): Role[] {
  const raw = readJsonFile(ctx.paths.roles, FILE);
  if (!isRecord(raw)) throw new ConfigError(`${FILE}: the file must hold a JSON object (got ${shown(raw)})`);
  for (const key of Object.keys(raw)) {
    if (key !== "roles") throw new ConfigError(`${FILE}: unknown field "${key}": the fields are roles`);
  }
  // A file that is not there is an empty one (§6.5.1). A file that is there says where its roles are.
  if (raw.roles === undefined) {
    if (!existsSync(ctx.paths.roles)) return [];
    throw new ConfigError(`${FILE}: roles is needed`);
  }
  if (!Array.isArray(raw.roles)) throw new ConfigError(`${FILE}: roles must be an array, one role per entry (got ${shown(raw.roles)})`);
  const ids = new Set<string>();
  // The ids of transports.json are read once for the file, and only if a role names a transport.
  let transports: string[] | undefined;
  const known = (): readonly string[] => (transports ??= transportIds(ctx));
  const roles = raw.roles.map((entry: unknown, index: number) => readRole(ctx, entry, index, ids, known));
  checkGrants(roles);
  return roles;
}

export function createRoles(ctx: Ctx): Roles {
  const list = (): Role[] => readRoles(ctx);
  return {
    list,
    get(id) {
      const roles = list();
      const role = roles.find((one) => one.id === id);
      if (role === undefined) throw new Refusal(404, `no role "${id}": the roles are ${roles.length === 0 ? "none" : roles.map((one) => one.id).join(", ")}`);
      return role;
    },
    manages(managerId) {
      return list().find((one) => one.id === managerId)?.manages ?? [];
    },
    managedBy(roleId) {
      return list().filter((one) => one.manages.includes(roleId)).map((one) => one.id);
    },
  };
}

/** How many tasks of the role wait: queued, with a worker, or parked. What its card shows, and what its timer looks at (§6.4.7). */
export function waitingTasks(ctx: Ctx, roleId: string): number {
  const row = queryOne(ctx.ledger, "SELECT COUNT(*) AS n FROM jobs WHERE kind = 'task' AND role = ? AND status IN ('queued', 'leased', 'parked')", [roleId]);
  return Number(row?.n ?? 0);
}

/** The newest task of the role as a list shows it: the last queued, whatever its status. Null when there is none. */
function lastTask(ctx: Ctx, queue: Queue, roleId: string): JobView | null {
  const row = queryOne(ctx.ledger, "SELECT id FROM jobs WHERE kind = 'task' AND role = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1", [roleId]);
  const job = row === undefined ? undefined : queue.get(String(row.id));
  if (job === undefined) return null;
  const { prompt: _prompt, task: _task, ...view } = job;
  return view;
}

/** The roles as the page and the commands list them (§6.19). */
export function roleViews(ctx: Ctx, queue: Queue, timers: Timers): RoleView[] {
  const roles = createRoles(ctx).list();
  return roles.map((role) => ({
    id: role.id,
    name: role.name,
    purpose: role.purpose,
    charter: role.charter,
    defaultTask: [...role.defaultTask],
    manages: [...role.manages],
    managedBy: roles.filter((one) => one.manages.includes(role.id)).map((one) => one.id),
    // Null until its timer is registered, which a server does when it starts (§6.5.1).
    schedule: timers.get(`role:${role.id}`) ?? null,
    transport: role.transport ?? null,
    queued: waitingTasks(ctx, role.id),
    lastTask: lastTask(ctx, queue, role.id),
  }));
}
