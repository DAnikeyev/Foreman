// What the tests of the registry stand on (§7.12, tests 5 to 11): targets that keep what they are
// given, one item of each kind a module registers, a module with every list, and what a registry
// keeps, to compare before and after a refusal.

import type { SettingsSection } from "../../../src/core/index.ts";
import type { HealthCheck } from "../../../src/health/index.ts";
import type { DrawerCard, Html, MainCard, Route, StateSlice } from "../../../src/http/index.ts";
import type { Validator } from "../../../src/jobs/index.ts";
import { createModuleRegistry } from "../../../src/modules/index.ts";
import type { Module, RegistryTargets } from "../../../src/modules/index.ts";
import type { PipelineHooks, StageDefinition } from "../../../src/pipeline/index.ts";
import type { ReportSectionHandler } from "../../../src/roles/index.ts";
import type { TimerDefinition } from "../../../src/timers/index.ts";
import type { TransportDefinition } from "../../../src/transports/index.ts";
import { raw } from "../../../src/modules/index.ts";

export type Registry = ReturnType<typeof createModuleRegistry>;

/** What the registry hands to the other registries, kept as it was given. */
export interface Handed {
  settings: SettingsSection[];
  timers: TimerDefinition[];
  steps: StageDefinition[];
  validators: [string, Validator][];
  handlers: ReportSectionHandler[];
  transports: TransportDefinition[];
  hooks: [string, PipelineHooks][];
}

export const nothing = (): Handed => ({ settings: [], timers: [], steps: [], validators: [], handlers: [], transports: [], hooks: [] });

/** Targets that keep every registration as it is given to them. */
export function targets(): { handed: Handed; list: RegistryTargets } {
  const handed = nothing();
  const list: RegistryTargets = {
    addSettings: (section) => void handed.settings.push(section),
    addTimer: (definition) => void handed.timers.push(definition),
    addStep: (definition) => void handed.steps.push(definition),
    addValidator: (role, validate) => void handed.validators.push([role, validate]),
    addReportHandler: (handler) => void handed.handlers.push(handler),
    addTransport: (definition) => void handed.transports.push(definition),
    addHooks: (owner, hooks) => void handed.hooks.push([owner, hooks]),
  };
  return { handed, list };
}

const mark = (markup: string): Html => raw(markup);

export const CARD: MainCard = { slot: "main", id: "one", title: "One", order: 1, render: () => mark("<p>one</p>") };
export const DRAWER: DrawerCard = { slot: "drawer", kind: "thing", load: () => ({ id: "t-1" }), title: () => "A thing", render: () => mark("<p>a thing</p>") };
export const ROUTE: Route = { method: "GET", path: "/api/desk", handle: () => ({ read: "by a module" }) };
export const SLICE: StateSlice = { id: "desk", read: () => 42 };
export const CHECK: HealthCheck = { code: "desk.empty", severity: "warning", run: () => [] };
export const SECTION: SettingsSection = { id: "desk", title: "Desk", fields: [{ key: "rate", label: "Rate", type: "integer", min: 1, max: 10, default: 5 }] };
export const TIMER: TimerDefinition = { id: "desk:daily", title: "Desk daily", spec: { kind: "daily", time: "09:00" }, fire: () => ({ note: "fired" }) };
export const STEP: StageDefinition = { id: "desk:publish", title: "Publish", effect: "external", run: () => undefined };
export const VALIDATE: Validator = () => [];
export const HANDLER: ReportSectionHandler = { heading: "Follow-ups", handle: () => undefined };
export const TRANSPORT: TransportDefinition = {
  id: "desk-cli",
  title: "Desk CLI",
  start: () => ({ id: "desk-cli", state: () => ({ id: "desk-cli", running: [], lastExit: null, lastError: null }), stop: async () => {} }),
};
export const HOOKS: PipelineHooks = { runEnded: () => undefined };

/** A module with every list a module has (types.ts). */
export const EVERY: Module = {
  id: "desk",
  title: "Desk",
  cards: [CARD, DRAWER],
  routes: [ROUTE],
  slices: [SLICE],
  healthChecks: [CHECK],
  settings: [SECTION],
  timers: [TIMER],
  steps: [STEP],
  validators: [{ role: "writer", validate: VALIDATE }],
  reportHandlers: [HANDLER],
  transports: [TRANSPORT],
  hooks: HOOKS,
};

/** What a registry keeps and what it handed, to compare before and after a refusal. */
export function snapshot(registry: Registry, handed: Handed): unknown {
  return { cards: registry.cards, routes: registry.routes, slices: registry.slices, healthChecks: registry.healthChecks, list: registry.list(), handed };
}

/** A fresh registry and what it keeps: what one is before anything was registered. */
export const fresh = (): unknown => ({ cards: [], routes: [], slices: [], healthChecks: [], list: [], handed: nothing() });

/** The ids of the cards and the kinds of the drawers, in their order. */
export const named = (registry: Registry): string[] => registry.cards.map((card) => (card.slot === "drawer" ? card.kind : card.id));

/** A route of the module that is right in every way but the one each case changes. */
export const route = (change: Partial<Route>): Route => ({ ...ROUTE, ...change });

/** A report handler of the test's, with what each case changes. */
export const handlerOf = (change: Record<string, unknown>): ReportSectionHandler => ({ ...HANDLER, ...change }) as unknown as ReportSectionHandler;
