// The module registry (§6.15). A module is a bundle of registrations, and this is where each of
// them is given to the one registry that runs it: cards, routes, slices and health checks are kept
// here, and the rest goes to the registries of the areas that own them. Everything of a module is
// read and found right before anything of it is kept, so a module that is refused changes nothing:
// the registries it hands to have no way to take a registration back.

import type { Module, ModuleRegistry, RegistryTargets } from "./types.ts";
import { ConfigError } from "../core/index.ts";
import type { Card, Route, StateSlice } from "../http/index.ts";
import { HEALTH_CODES } from "../health/index.ts";
import type { HealthCheck } from "../health/index.ts";
import { checkCard, checkHealthCheck, checkRoute, checkSlice, listOf, readId } from "./checks.ts";
import { checkHooks, checkReportHandlers, checkSettings, checkStep, checkTimer, checkTransport, checkValidators, KERNEL_SECTION_IDS, KERNEL_TRANSPORT } from "./given.ts";

/** What the registry keeps itself, in the order of the registrations. */
interface Kept {
  cards: Card[];
  routes: Route[];
  slices: StateSlice[];
  healthChecks: HealthCheck[];
}

/** A list of a module, or its hooks, as the contract types it: what is read as unknown is kept as what it is, once it was found right. */
type Given<K extends keyof Module> = NonNullable<Module[K]>;

export function createModuleRegistry(targets: RegistryTargets): ModuleRegistry {
  const modules: Module[] = [];
  const kept: Kept = { cards: [], routes: [], slices: [], healthChecks: [] };
  /** Every name that must be one registration's alone. The kernel's are there from the first: its keys, its codes, its sections and its transport are nobody else's. */
  const ids = new Set<string>();
  const cardIds = new Set<string>();
  const drawerKinds = new Set<string>();
  const routeKeys = new Set<string>();
  const sliceIds = new Set<string>();
  const codes = new Set<string>(HEALTH_CODES.map((one) => one.code));
  const sectionIds = new Set<string>(KERNEL_SECTION_IDS);
  const timerIds = new Set<string>();
  const stepIds = new Set<string>();
  const transportIds = new Set<string>([KERNEL_TRANSPORT]);
  const headings = new Set<string>();

  function register(module: Module): void {
    const { id } = readId(module);
    if (ids.has(id)) throw new ConfigError(`the module "${id}" is registered twice: each module has its own id`);
    const where = `the module "${id}"`;
    const source = module as unknown as Record<string, unknown>;

    // ---- read: nothing is kept yet ----
    /** The names this module takes. They are taken only once the whole of it was found right. */
    const claims: [Set<string>, string][] = [];
    /** What this module has taken so far, by the set it belongs to: a name is one registration's alone, here too and not only across modules. */
    const mine = new Map<Set<string>, Set<string>>();
    const claim = (taken: Set<string>, name: string, said: string): void => {
      const here = mine.get(taken);
      if (taken.has(name) || here?.has(name)) throw new ConfigError(`${said} is registered twice`);
      if (here === undefined) mine.set(taken, new Set([name]));
      else here.add(name);
      claims.push([taken, name]);
    };

    // Every list is asked for once, and the one that was found right is the one that is kept: a module may make a list when it is asked for it.
    const cards = listOf(source, "cards", where) as Given<"cards">;
    cards.forEach((card, at) => {
      checkCard(card, `${where}: cards[${at}]`);
      if (card.slot === "drawer") claim(drawerKinds, card.kind, `${where}: the drawer of the kind "${card.kind}"`);
      else claim(cardIds, card.id, `${where}: the card "${card.id}"`);
    });

    const routes = listOf(source, "routes", where) as Given<"routes">;
    routes.forEach((route, at) => {
      checkRoute(route, `${where}: routes[${at}]`);
      claim(routeKeys, `${route.method} ${route.path}`, `${where}: the route ${route.method} ${route.path}`);
    });

    const slices = listOf(source, "slices", where) as Given<"slices">;
    slices.forEach((slice, at) => {
      checkSlice(slice, `${where}: slices[${at}]`);
      claim(sliceIds, slice.id, `the slice "${slice.id}"`);
    });

    const healthChecks = listOf(source, "healthChecks", where) as Given<"healthChecks">;
    healthChecks.forEach((check, at) => {
      checkHealthCheck(check, `${where}: healthChecks[${at}]`);
      // At most one finding a code (§6.20): two checks under one code would make the one hide the other.
      claim(codes, check.code, `${where}: the health check "${check.code}"`);
    });

    const settings = listOf(source, "settings", where) as Given<"settings">;
    settings.forEach((section) => {
      const sectionId = checkSettings(section, id);
      // Two sections of one id would read one row of the ledger, and come to say two things of it.
      claim(sectionIds, sectionId, `${where}: the settings section "${sectionId}"`);
    });

    const timers = listOf(source, "timers", where) as Given<"timers">;
    timers.forEach((definition) => {
      const timerId = checkTimer(definition, id);
      claim(timerIds, timerId, `${where}: the timer "${timerId}"`);
    });

    const steps = listOf(source, "steps", where) as Given<"steps">;
    steps.forEach((definition) => {
      const stepId = checkStep(definition, id);
      claim(stepIds, stepId, `${where}: the step "${stepId}"`);
    });

    const validators = listOf(source, "validators", where) as Given<"validators">;
    checkValidators(validators, id);

    const handlers = listOf(source, "reportHandlers", where) as Given<"reportHandlers">;
    checkReportHandlers(handlers, id).forEach((key, at) => {
      // One heading, one handler, in any case (§6.9): the key is the heading as the registry of the roles keeps it.
      claim(headings, key, `${where}: a report handler for the heading "${handlers[at].heading}"`);
    });

    const transports = listOf(source, "transports", where) as Given<"transports">;
    transports.forEach((definition) => {
      const transportId = checkTransport(definition, id);
      claim(transportIds, transportId, `${where}: the transport "${transportId}"`);
    });

    const hooks = source.hooks as Given<"hooks"> | undefined;
    if (hooks !== undefined) checkHooks(hooks, id);
    claims.push([ids, id]);

    // ---- keep ----
    // The registries of the other areas are asked first. Every rule of theirs that the contract
    // states was read above, so one refuses only on a rule nobody wrote here: then nothing of this
    // registry was changed. What a target was given before that cannot be taken back from it.
    settings.forEach((section) => targets.addSettings(section));
    timers.forEach((definition) => targets.addTimer(definition));
    steps.forEach((definition) => targets.addStep(definition));
    validators.forEach(({ role, validate }) => targets.addValidator(role, validate));
    handlers.forEach((handler) => targets.addReportHandler(handler));
    transports.forEach((definition) => targets.addTransport(definition));
    if (hooks !== undefined) targets.addHooks(id, hooks);

    for (const [taken, name] of claims) taken.add(name);
    kept.cards.push(...cards);
    kept.routes.push(...routes);
    kept.slices.push(...slices);
    kept.healthChecks.push(...healthChecks);
    modules.push(module);
  }

  return {
    register,
    list: () => [...modules],
    get cards(): readonly Card[] {
      return [...kept.cards];
    },
    get routes(): readonly Route[] {
      return [...kept.routes];
    },
    get slices(): readonly StateSlice[] {
      return [...kept.slices];
    },
    get healthChecks(): readonly HealthCheck[] {
      return [...kept.healthChecks];
    },
  };
}
