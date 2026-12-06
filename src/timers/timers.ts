// The timer registry and the never-twice rule (§6.4). A moment is identified by its instant, the
// `nextRunAt` that is due, and the schedule moves in the same transaction as the action: a second
// process finds no due row, and a crash leaves either both or neither. A timer never does the work
// itself: its action is registered here by the area that owns the work.
import { ConfigError, Refusal, addEvent, execute, iso, isRecord, query, queryOne, tx } from "../core/index.ts";
import type { Ctx, Row } from "../core/index.ts";
import { act, cut, following, said } from "./fire.ts";
import { ALL, CHANGED, DUE, MAKE, OFF, ONE, RAN, RETITLE, SPENT, columnsOf, isMoment, toRow } from "./rows.ts";
import { describeSpec, momentOf, nextAt, readSpec, shown } from "./spec.ts";
import type { TimerAction, TimerDefinition, TimerFiring, TimerPatch, TimerRow, TimerSpec, Timers } from "./types.ts";

/** How often the server looks for what is due (§6.4.3). */
export const DEFAULT_TIMER_LOOK_MS: number = 20000;

const TIMER_ID = /^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$/;
/** How many ids the refusal of an unknown timer names before it says how many more there are. */
const MOST_LISTED = 20;

/** What a change looks like, as a message says it. The route of the page takes a spec beside `enabled` (§6.16), and `set` takes it under `spec`: a caller that gives the one body as the other is told so here. */
const CHANGE_SHAPES = '{ "enabled": true }, { "spec": { "kind": "daily", "time": "09:00" } }, or both';
const CHANGE_BOTH = '{ "enabled": true, "spec": { "kind": "daily", "time": "09:00" } }';

/** A change of a timer as `set` takes it, read and checked. Throws ConfigError. */
function readPatch(patch: TimerPatch, where: string): { enabled: boolean | undefined; spec: TimerSpec | undefined } {
  if (!isRecord(patch)) throw new ConfigError(`${where}: the change must be an object (got ${shown(patch)}): give ${CHANGE_SHAPES}`);
  for (const key of Object.keys(patch)) {
    if (key !== "enabled" && key !== "spec") {
      throw new ConfigError(`${where}: unknown field "${key}": a change has enabled and spec only, and a spec goes under "spec": give ${CHANGE_BOTH}`);
    }
  }
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
    throw new ConfigError(`${where}: enabled must be true or false (got ${shown(patch.enabled)})`);
  }
  return { enabled: patch.enabled, spec: patch.spec === undefined ? undefined : readSpec(patch.spec, where) };
}

export function createTimers(ctx: Ctx): Timers {
  /** What was registered here, by id: the action of a due row is looked up among these. */
  const definitions = new Map<string, TimerAction>();
  const listeners = new Set<() => void>();
  /** A change made inside another change of this process is told once, when the outer one is committed. */
  let depth = 0;
  let untold = false;

  function changed(): void {
    if (depth > 0) {
      untold = true;
      return;
    }
    untold = false;
    for (const listener of [...listeners]) {
      // A listener is told, not obeyed: one that fails keeps the others from hearing nothing.
      try {
        listener();
      } catch (error) {
        console.error(`timers: a listener failed (${said(error)})`);
      }
    }
  }

  const one = (id: string): Row | undefined => queryOne(ctx.ledger, ONE, [id]);

  /** The refusal of an id nobody has. It lists what there is, so that the next call names one. */
  function missing(id: string): Refusal {
    const ids = query(ctx.ledger, "SELECT id FROM timers ORDER BY id").map((row) => String(row.id));
    const kept = ids.slice(0, MOST_LISTED).join(", ");
    const list = ids.length <= MOST_LISTED ? kept : `${kept}, and ${ids.length - MOST_LISTED} more`;
    return new Refusal(404, `no timer ${id}: the timers are ${ids.length === 0 ? "none" : list}`);
  }

  function register(definition: TimerDefinition): void {
    const id = definition?.id;
    if (typeof id !== "string" || !TIMER_ID.test(id)) {
      throw new ConfigError(`a timer id must match ^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$ (got ${shown(id)})`);
    }
    if (definitions.has(id)) throw new ConfigError(`timer ${id} is registered twice: a timer definition is registered once`);
    const title = definition.title;
    if (typeof title !== "string" || title.trim() === "") {
      throw new ConfigError(`timer ${id}: title must be a non-empty text (got ${shown(title)})`);
    }
    if (typeof definition.fire !== "function") {
      throw new ConfigError(`timer ${id}: fire must be a function (got ${shown(definition.fire)})`);
    }
    const spec = readSpec(definition.spec, `timer ${id}`);
    const made = tx(ctx.ledger, () => {
      const at = iso(ctx.clock());
      if (execute(ctx.ledger, MAKE, [id, title, ...columnsOf(spec), at]) === 1) return true;
      // The row is there: the operator's spec and its switch are kept. The title follows the definition.
      execute(ctx.ledger, RETITLE, [title, id, title]);
      return false;
    });
    definitions.set(id, definition.fire);
    if (made) changed();
  }

  const list = (): TimerRow[] => query(ctx.ledger, ALL).map((row) => toRow(ctx, row));

  function get(id: string): TimerRow | undefined {
    const row = one(id);
    return row === undefined ? undefined : toRow(ctx, row);
  }

  function set(id: string, patch: TimerPatch): TimerRow {
    const change = readPatch(patch, `timer ${id}`);
    const nowMs = ctx.clock();
    const at = iso(nowMs);
    let wrote = false;
    const row = tx(ctx.ledger, () => {
      const raw = one(id);
      if (raw === undefined) throw missing(id);
      if (change.spec === undefined && change.enabled === undefined) return toRow(ctx, raw);
      // The stored spec is read only where a spec is kept: a row a hand made wrong can be set again.
      const spec = change.spec ?? toRow(ctx, raw).spec;
      const enabled = change.enabled ?? raw.enabled === 1;
      // A one-shot has one moment: it must be ahead when it is given, and whenever the timer is left on.
      const oneShot = spec.kind === "one-shot";
      const ahead = oneShot && (momentOf(spec.at) ?? Number.NaN) > nowMs;
      if (oneShot && !ahead && (enabled || change.spec !== undefined)) {
        throw new ConfigError(`timer ${id}: ${spec.at} is not after now: give a moment ahead`);
      }
      const next = enabled ? nextAt(spec, nowMs) : null;
      const nextRunAt = next === null ? null : iso(next);
      execute(ctx.ledger, CHANGED, [...columnsOf(spec), enabled ? 1 : 0, nextRunAt, at, id]);
      const words = enabled ? `${describeSpec(spec)}${nextRunAt === null ? "" : `; next run at ${nextRunAt}`}` : "off";
      addEvent(ctx.ledger, { at, kind: "timer.changed", message: `${id}: ${words}`, data: { timer: id } });
      wrote = true;
      return toRow(ctx, one(id) as Row);
    });
    if (wrote) changed();
    return row;
  }

  /** A due row that cannot be read is turned off with what is wrong on it: it must neither stop the other timers nor be told of at every look. */
  function unreadable(id: string, dueAt: string | null, at: string, message: string): TimerFiring {
    const error = cut(`it is turned off, for its row cannot be read: ${message}`);
    execute(ctx.ledger, OFF, [at, error, at, id]);
    addEvent(ctx.ledger, { at, kind: "timer.failed", message: `${id} failed: ${error}`, data: { timer: id } });
    return { id, dueAt, result: { error } };
  }

  /** The due row as it can be fired, or what is wrong with it: a row a hand made wrong, or one that lost its moment. */
  function readDue(raw: Row): { row: TimerRow; dueAt: string } | { wrong: string } {
    try {
      const row = toRow(ctx, raw);
      // A due row has a moment. One that lost it is turned off, as a row that cannot be read is.
      if (row.nextRunAt === null) throw new ConfigError(`the stored timer ${String(raw.id)}: nextRunAt is needed`);
      return { row, dueAt: row.nextRunAt };
    } catch (error) {
      // Only what the row is is caught here: the action's own failure is on the timer, and not a wrong row.
      if (!(error instanceof ConfigError)) throw error;
      return { wrong: error.message };
    }
  }

  /** §6.4.3, steps 2 to 5, for one due row. */
  function spend(raw: Row, action: TimerAction, nowMs: number, at: string): TimerFiring {
    const id = String(raw.id);
    const read = readDue(raw);
    if ("wrong" in read) return unreadable(id, isMoment(raw.nextRunAt) ? raw.nextRunAt : null, at, read.wrong);
    const { row, dueAt } = read;
    // A one-shot has one moment, and this was it: it turns itself off.
    const next = row.spec.kind === "one-shot" ? null : following(row.spec, Date.parse(dueAt), nowMs);
    // The schedule moves before the action runs and in its transaction: an action that reads it sees the next moment.
    execute(ctx.ledger, SPENT, [next === null ? null : iso(next), next === null ? 0 : 1, at, dueAt, at, id]);
    return { id, dueAt, result: act(ctx, id, action, at, "") };
  }

  function check(): TimerFiring[] {
    const nowMs = ctx.clock();
    const at = iso(nowMs);
    const done: TimerFiring[] = [];
    depth += 1;
    try {
      tx(ctx.ledger, () => {
        for (const raw of query(ctx.ledger, DUE, [at])) {
          // A due row whose action is not registered here waits: it is for a process that has it to spend.
          const action = definitions.get(String(raw.id));
          if (action !== undefined) done.push(spend(raw, action, nowMs, at));
        }
      });
    } finally {
      depth -= 1;
    }
    if (done.length > 0 || untold) changed();
    return done;
  }

  function start(lookMs?: number): () => void {
    const every = lookMs !== undefined && Number.isFinite(lookMs) && lookMs > 0 ? lookMs : DEFAULT_TIMER_LOOK_MS;
    let handle: NodeJS.Timeout | undefined;
    let stopped = false;
    /** One look. A look that throws is said and goes on: its moment stays due in the ledger, and the next look takes it. */
    const look = (): void => {
      try {
        timers.check();
      } catch (error) {
        console.error(`timers: a look failed (${said(error)}): what is due waits for the next look`);
      }
      if (stopped) return;
      handle = setTimeout(look, every);
      // The looks never hold a process up by themselves: a process ends when its server has.
      handle.unref();
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(handle);
    };
  }

  function runNow(id: string): TimerFiring {
    const at = iso(ctx.clock());
    const failure: { message?: string } = {};
    const firing = tx(ctx.ledger, () => {
      if (one(id) === undefined) throw missing(id);
      const action = definitions.get(id);
      if (action === undefined) {
        throw new Refusal(409, `timer ${id} has no action in this process: fire it from the server, where its definition is registered`);
      }
      execute(ctx.ledger, RAN, [at, at, id]);
      const result = act(ctx, id, action, at, " (by the operator)");
      if ("error" in result) failure.message = result.error;
      return { id, dueAt: null, result };
    });
    // The error is on the timer and in the log before it is refused: the call is refused, the record is not undone.
    changed();
    if (failure.message !== undefined) throw new Refusal(409, `timer ${id} failed: ${failure.message}`);
    return firing;
  }

  const timers: Timers = {
    register,
    list,
    get,
    set,
    check,
    start,
    runNow,
    nextAt,
    readSpec,
    onChange(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return timers;
}
