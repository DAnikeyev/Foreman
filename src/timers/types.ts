import type { Ctx } from "../core/index.ts";

export interface IntervalSpec {
  kind: "interval";
  everyMinutes: number;
}
export interface DailySpec {
  kind: "daily";
  /** "HH:MM", the machine's local time. */
  time: string;
}
export interface WeeklySpec {
  kind: "weekly";
  time: string;
  /** 0 to 6, Sunday = 0. */
  weekday: number;
}
export interface OneShotSpec {
  kind: "one-shot";
  /** ISO 8601; without a zone, the machine's local time. */
  at: string;
}
export type TimerSpec = IntervalSpec | DailySpec | WeeklySpec | OneShotSpec;

export interface TimerRow {
  id: string;
  title: string;
  spec: TimerSpec;
  enabled: boolean;
  nextRunAt: string | null;
  lastFiredAt: string | null;
  /** The instant of the moment that fired last: what makes it never twice. */
  lastFiredKey: string | null;
  lastError: string | null;
  updatedAt: string;
}

export type FireOutcome = { note: string } | { skipped: string };
export type FireResult = FireOutcome | { error: string };

export interface TimerFiring {
  id: string;
  /** The moment that was due; null for `runNow`. */
  dueAt: string | null;
  result: FireResult;
}

/** Synchronous: it writes only through the ledger, and it is called inside the transaction that spends the moment. */
export type TimerAction = (ctx: Ctx) => FireOutcome;

export interface TimerDefinition {
  /** ^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$ */
  id: string;
  title: string;
  /** The spec the timer starts with. */
  spec: TimerSpec;
  fire: TimerAction;
}

export interface TimerPatch {
  enabled?: boolean;
  spec?: TimerSpec;
}

export interface Timers {
  /** Makes the row when there is none: disabled, with the definition's spec. A row that is there keeps its spec. Throws ConfigError for an id twice. */
  register(definition: TimerDefinition): void;
  /** The registered timers, by id. */
  list(): TimerRow[];
  get(id: string): TimerRow | undefined;
  /** §6.4.6. One transaction. Throws ConfigError and Refusal (404). */
  set(id: string, patch: TimerPatch): TimerRow;
  /** §6.4.3. One transaction for all that is due. Returns what it did, oldest due first. */
  check(): TimerFiring[];
  /** Calls `check()` at once and then every `lookMs` (20000 unless given). Returns what stops it. */
  start(lookMs?: number): () => void;
  /** Runs the action now; the schedule does not move. Throws Refusal (404, 409). */
  runNow(id: string): TimerFiring;
  /** §6.4.2. */
  nextAt(spec: TimerSpec, after: number): number | null;
  /** Reads a spec from JSON. Throws ConfigError. */
  readSpec(value: unknown, where: string): TimerSpec;
  /** Called after a change that succeeded in this process: a `check` that fired, a `register` that made a row, a `set`, a `runNow` that fired. Returns what removes the listener. */
  onChange(listener: () => void): () => void;
}
