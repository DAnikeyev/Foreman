import type { Ctx, EventInput, Ledger, Param, Row, SettingsSection } from "../core/index.ts";
import type { HealthCheck } from "../health/index.ts";
import type { Card, Html, Route, StateSlice } from "../http/index.ts";
import type { Validator } from "../jobs/index.ts";
import type { PipelineHooks, StageDefinition } from "../pipeline/index.ts";
import type { ReportSectionHandler } from "../roles/index.ts";
import type { TimerDefinition } from "../timers/index.ts";
import type { TransportDefinition } from "../transports/index.ts";
import { ConfigError, Refusal } from "../core/index.ts";

export interface Module {
  /** ^[a-z][a-z0-9-]*$: unique, and not "kernel". */
  id: string;
  title: string;
  cards?: Card[];
  routes?: Route[];
  slices?: StateSlice[];
  healthChecks?: HealthCheck[];
  settings?: SettingsSection[];
  timers?: TimerDefinition[];
  steps?: StageDefinition[];
  validators?: { role: string; validate: Validator }[];
  reportHandlers?: ReportSectionHandler[];
  transports?: TransportDefinition[];
  hooks?: PipelineHooks;
}

/** The default export of a company module. */
export type ModuleLoader = (foreman: ModuleApi) => Module | Module[];

export interface HtmlTag {
  (strings: TemplateStringsArray, ...values: unknown[]): Html;
}

export interface ModuleApi {
  html: HtmlTag;
  raw(value: string): Html;
  pathUrl(path: string): Html;
  Refusal: typeof Refusal;
  ConfigError: typeof ConfigError;
  addEvent(ledger: Ledger, event: EventInput): number;
  /** Reads any table (§6.1). A module writes no row by hand: what it changes, it changes through what it is given. */
  query(ledger: Ledger, sql: string, params?: Param[]): Row[];
  queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined;
  now(ctx: Ctx): string;
  iso(ms: number): string;
  toRelative(root: string, file: string): string;
}

/** Where the registry gives what is not kept in it. */
export interface RegistryTargets {
  addSettings(section: SettingsSection): void;
  addTimer(definition: TimerDefinition): void;
  addStep(definition: StageDefinition): void;
  addValidator(role: string, validate: Validator): void;
  addReportHandler(handler: ReportSectionHandler): void;
  addTransport(definition: TransportDefinition): void;
  /** The owner is the module's id (§6.3.12). */
  addHooks(owner: string, hooks: PipelineHooks): void;
}

export interface ModuleRegistry {
  /** Throws ConfigError. A module that is refused changes nothing. */
  register(module: Module): void;
  list(): Module[];
  readonly cards: readonly Card[];
  readonly routes: readonly Route[];
  readonly slices: readonly StateSlice[];
  readonly healthChecks: readonly HealthCheck[];
}
