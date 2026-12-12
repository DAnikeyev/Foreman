import type { DatabaseSync } from "node:sqlite";

/** Milliseconds since the epoch. Every decision about time reads a clock that was injected. */
export type Clock = () => number;

/** One row as SQLite gives it: column names as keys. */
export type Row = Record<string, unknown>;

/** What SQLite binds. node:sqlite binds no boolean: a flag is 1 or 0. */
export type Param = string | number | null;

/** One schema change. Additive only (§6.1). */
export interface Migration {
  version: number;
  name: string;
  /** The SQL of the change, applied as it is; its first line is `PRAGMA user_version = {version};`. */
  sql: string;
}

export interface Ledger {
  /** Absolute path of the SQLite file. */
  readonly file: string;
  readonly db: DatabaseSync;
  /** The number of the last migration applied, as the file says. */
  readonly schemaVersion: number;
  readonly isOpen: boolean;
  /** Closes the file. A second call does nothing. */
  close(): void;
}

export interface CompanyConfig {
  /** The company's name: the page and every prompt show it. */
  name: string;
  /** The HTTP header that carries the token on every POST. */
  tokenHeader: string;
  /** The start of every id: a run's and a job's. */
  ids: { run: string; job: string };
  /** How the command line is started on this machine. */
  cli: string;
  /** The command strings a prompt shows. `wake` is the one command of the file that Foreman starts itself (§6.12): a command line as `transports.json` writes one, absent unless the file gives it. */
  commands: { worker: string; next: string; done: string; fail: string; delegate: string; wake?: string[] };
  server: { port: number };
  paths: { state: string; instructions: string; automation: string };
  limits: { promptChars: number; taskChars: number; reportBytes: number; bodyBytes: number };
  /** Company modules: paths relative to the root. */
  modules: string[];
  /** The pipeline the routine starts; null for the first of pipeline.json. */
  routine: { pipeline: string | null };
}

/** Absolute paths, built from the root and the company file. */
export interface CompanyPaths {
  readonly company: string;
  readonly roles: string;
  readonly pipelines: string;
  readonly transports: string;
  readonly state: string;
  readonly ledger: string;
  readonly log: string;
  readonly server: string;
  readonly prompts: string;
  readonly watch: string;
  readonly instructions: string;
  readonly automation: string;
}

/** What every area works with. */
export interface Ctx {
  /** The company's root folder: absolute and real. */
  readonly root: string;
  readonly company: CompanyConfig;
  readonly paths: CompanyPaths;
  readonly ledger: Ledger;
  readonly clock: Clock;
}

/** One field of a settings section. */
export interface FieldDef {
  /** ^[a-z][A-Za-z0-9]*$; unique in its section. */
  key: string;
  label: string;
  /** A field of a list (`string[]`, `integer[]`) is given in a form and on the command line as one text of items separated by commas (§6.23). */
  type: "boolean" | "integer" | "number" | "string" | "string[]" | "integer[]";
  /** Of integer, number and the numbers of integer[]: the least and the most. */
  min?: number;
  max?: number;
  /** Of string[] and integer[]: how many items, at the least and at the most. */
  minItems?: number;
  maxItems?: number;
  /** Of string: the only values allowed. */
  options?: string[];
  about?: string;
  /**
   * What is true of the field while a server of the company runs, because a server reads the field
   * when it starts and goes on with what it read (§6.23). The page is the server's own, so it shows
   * the sentence beside the field; `settings set` gives it as `note` when a server answers.
   */
  whileRunning?: string;
  default: boolean | number | string | string[] | number[];
}

/** A group of settings kept in the ledger. An area defines its own; a module may add one. */
export interface SettingsSection {
  /** ^[a-z][a-z0-9-]*$; unique. */
  id: string;
  title: string;
  fields: FieldDef[];
  /** Checks the section as a whole, once its fields are checked. Throws ConfigError. Runs at a write alone (`changeSettings`, §6.23): `readSettings` never runs it. */
  validate?(values: Record<string, unknown>): void;
}

/** Section id, then field key, then value. A section with no row in the ledger has its defaults. */
export type Settings = Record<string, Record<string, unknown>>;

export interface EventInput {
  at: string;
  kind: string;
  message: string;
  jobId?: string | null;
  runId?: string | null;
  /** Kept as JSON. */
  data?: unknown;
}

export interface EventRow {
  id: number;
  at: string;
  kind: string;
  message: string;
  jobId: string | null;
  runId: string | null;
  /** The parsed `data`; null when there is none or it is not JSON. */
  data: unknown;
}

/** What fills the placeholders of a command template (§6.5.3). `{worker}` and `{reason}` have defaults. */
export interface CommandValues {
  cli: string;
  worker?: string;
  job?: string;
  file?: string;
  reason?: string;
  role?: string;
  task?: string;
}
