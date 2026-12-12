// A company of the test's own with the page whole on it: a folder in the temporary files, a clock
// the test moves, the real queue and timers, the kernel's modules registered through the real
// registry into the real registries of every area, and the server on any free port of the loopback.
// What a composition root gives the server is read here from the same ledger. Nothing reaches the
// machine: no model, no network beyond the loopback, and the clock is the test's.

import type { TestContext } from "node:test";
import { iso, loadCompany, readSettings, VERSION } from "../../../src/core/index.ts";
import type { Ctx, Settings, SettingsSection } from "../../../src/core/index.ts";
import { assessHealth } from "../../../src/health/index.ts";
import type { Health } from "../../../src/health/index.ts";
import { buildState, createHttp, KERNEL_STATE_KEYS } from "../../../src/http/index.ts";
import type { CardContext, DrawerCard, HttpHandle, MainCard, StateDocument } from "../../../src/http/index.ts";
import { createQueue, createValidatorRegistry, QUEUE_SETTINGS } from "../../../src/jobs/index.ts";
import type { AcceptStep, Queue } from "../../../src/jobs/index.ts";
import { createModuleRegistry, KERNEL_MODULES } from "../../../src/modules/index.ts";
import type { Module, ModuleRegistry } from "../../../src/modules/index.ts";
import { createHookRegistry, createStepRegistry, DEFAULT_STALE_MS, loadPipelines, routineTimer } from "../../../src/pipeline/index.ts";
import { createReportHandlers, createRoles, reportProtocol, roleTimers } from "../../../src/roles/index.ts";
import { createTimers } from "../../../src/timers/index.ts";
import type { Timers } from "../../../src/timers/index.ts";
import { createBridgeTransport, createHeadlessTransport, createTransportRegistry, createWorkerSteps, loadTransports, transportSettings, WORKER_SETTINGS } from "../../../src/transports/index.ts";
import type { TransportRegistry, TransportState, WorkerView } from "../../../src/transports/index.ts";
import { usageSummary } from "../../../src/usage/index.ts";
import type { UsageSummary } from "../../../src/usage/index.ts";
import { json, request } from "../../core/helpers/request.ts";
import type { Answer } from "../../core/helpers/request.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";

/** A text with everything markup is made of: a tag, a quote of each kind, an ampersand. Every text of the fixtures that a person or a model could write holds it, so that a card that lets one through as markup is caught. */
export const HOSTILE = `<script>alert("x")</script> & 'quoted'`;

/** One role, `writer`, whose report is `company/reports/writer/<job>.md`: the ten fields of §6.5.4. */
export const ROLE: Record<string, unknown> = {
  id: "writer",
  name: `Writer ${HOSTILE}`,
  purpose: `Writes the report ${HOSTILE}.`,
  charter: "company/roles/writer/charter.md",
  defaultTask: ["Write today's report."],
  writes: [{ path: "company/reports/writer/<job>.md", shape: "A report" }],
  commands: [],
  rules: ["Never give a number without its source."],
  manages: [],
  scheduleDefault: { kind: "daily", time: "09:00" },
};

/** A second role, `editor`, that manages the writer: what the card of the roles says of a grant. */
export const MANAGER: Record<string, unknown> = { ...ROLE, id: "editor", name: "Editor", purpose: "Judges the report.", charter: null, defaultTask: [], manages: ["writer"] };

/** One pipeline, `brief`: a `job` stage of the writer, then an `operator` stage. */
export const PIPELINE: Record<string, unknown> = {
  pipelines: [
    {
      id: "brief",
      title: "A brief",
      stages: [
        { name: "draft", title: `Write the draft ${HOSTILE}`, kind: "job", role: "writer", authority: "propose", task: ["Write the draft."], reads: [], notReads: [], writes: [{ path: "company/reports/writer/<run>.md", shape: "The draft" }], commands: [], rules: [] },
        { name: "release", title: "Approve the brief", kind: "operator" },
      ],
    },
  ],
};

export interface RigOptions {
  world?: WorldOptions;
  /** Company modules, registered after the kernel's. */
  modules?: Module[];
  /** What the server is told of the transport in force: the bridge's own state, which started nothing, unless given. A test gives a state as a worker's exit leaves it. */
  transport?: () => TransportState;
  /** What the server is told of every transport it runs, the one in force first (§6.12): the one `transport` gives alone, unless given. */
  transports?: () => TransportState[];
}

export interface Rig {
  readonly world: World;
  readonly ctx: Ctx;
  readonly queue: Queue;
  readonly timers: Timers;
  readonly registry: ModuleRegistry;
  readonly transports: TransportRegistry;
  /** The kernel's three settings sections, in the order of §6.23, then those of the modules. */
  readonly sections: SettingsSection[];
  readonly handle: HttpHandle;
  /** The settings in force. */
  settings(): Settings;
  health(): Health;
  workers(): WorkerView[];
  usage(filter: { days: number; jobId?: string; role?: string; worker?: string }): UsageSummary;
  /** The document a card is given, as the server gives it (§6.15), with no main card rendered in it; and the slices beside it. */
  document(): { state: StateDocument; slices: Record<string, unknown> };
  /** The context of a main card. */
  context(): CardContext;
  /** Every main card of the registry, rendered: its HTML by its id. */
  render(): Record<string, string>;
  /** What the drawer of a kind answers for an item; undefined when its card loads nothing. */
  drawer(kind: string, id: string): { title: string; html: string } | undefined;
  get(path: string): Promise<Answer>;
  /** A POST with the token in the header the company names; a token of null sends none. */
  post(path: string, body?: unknown, token?: string | null): Promise<Answer>;
  /** `GET /api/state`: the document the page consumes. */
  state(): Promise<StateDocument>;
  /** Stops the server and starts the whole wiring again, on a second context of the same company: what a restart is. */
  restart(): Promise<void>;
  /** How many times the server was asked to stop (§6.21): what the card of the health asks for. */
  stops(): number;
  /** Closes the server, then the company, then removes its folder. A second call does nothing. */
  close(): Promise<void>;
}

/** Everything one start wires: what a composition root makes before it listens. */
interface Wiring {
  ctx: Ctx;
  queue: Queue;
  timers: Timers;
  registry: ModuleRegistry;
  transports: TransportRegistry;
  sections: SettingsSection[];
  handle: HttpHandle;
  settings(): Settings;
  health(): Health;
  transport: () => TransportState;
  /** Every transport the server runs, the one in force first. */
  running(): TransportState[];
  workers(): WorkerView[];
  usage(filter: { days: number }): UsageSummary;
  stops(): number;
}

/** Makes the company, registers the kernel's modules and the timers of the roles and of the routine as a composition root does, and listens on any free port. `server.port` is 0: no test asks a port of the machine. */
async function wire(ctx: Ctx, modules: readonly Module[], given?: Pick<RigOptions, "transport" | "transports">): Promise<Wiring> {
  const timers = createTimers(ctx);
  const validators = createValidatorRegistry();
  const handlers = createReportHandlers();
  const steps = createStepRegistry();
  const hooks = createHookRegistry();
  const transports = createTransportRegistry();
  transports.add(createBridgeTransport());
  for (const config of loadTransports(ctx)) transports.add(createHeadlessTransport(config));
  // The queue as a start makes it (§7.13): with the validators, and the report protocol as the step that accepts a report (§6.7). A handler a module registers is there when a report comes.
  const acceptSteps: AcceptStep[] = [];
  const queue = createQueue(ctx, { validators, acceptSteps });
  acceptSteps.push(reportProtocol(handlers, queue));
  const sections: SettingsSection[] = [transportSettings((id) => transports.ids().includes(id)), QUEUE_SETTINGS, WORKER_SETTINGS];
  const registry = createModuleRegistry({
    addSettings: (section) => sections.push(section),
    addTimer: (definition) => timers.register(definition),
    addStep: (definition) => steps.add(definition),
    addValidator: (role, validate) => validators.set(role, validate),
    addReportHandler: (handler) => handlers.register(handler),
    addTransport: (definition) => transports.add(definition),
    addHooks: (owner, owned) => hooks.add(owner, owned),
  });
  for (const module of [...KERNEL_MODULES, ...modules]) registry.register(module);
  // The timers of the roles and of the routine come after the modules, as a start does (§7.13).
  for (const definition of roleTimers(ctx, createRoles(ctx), queue)) timers.register(definition);
  timers.register(routineTimer(ctx));

  const settings = (): Settings => readSettings(ctx.ledger, sections);
  const bridge = createBridgeTransport().start({ ctx, queue });
  // What is said of the transport in force: the bridge's own state, which started nothing, unless the test gives one.
  const transport = given?.transport ?? ((): TransportState => bridge.state());
  // Every transport the server is said to run: the one in force alone, unless the test gives more (§6.12).
  const running = given?.transports ?? ((): TransportState[] => [transport()]);
  const health = (): Health =>
    assessHealth(
      ctx,
      {
        idleMinutes: Number(settings().worker.idleMinutes),
        transportId: String(settings().transport.id),
        registeredTransports: transports.ids(),
        transport: transport(),
        transports: running(),
        following: [],
        validated: validators.roles(),
        configs: [
          { file: "company/config/company.json", read: (at) => void loadCompany(at.root) },
          { file: "company/config/roles.json", read: (at) => void createRoles(at).list() },
          { file: "company/config/pipeline.json", read: (at) => void loadPipelines(at) },
          { file: "company/config/transports.json", read: (at) => void loadTransports(at) },
        ],
        staleMs: DEFAULT_STALE_MS,
      },
      registry.healthChecks,
    );
  const workers = (): WorkerView[] => createWorkerSteps(ctx, queue).list();
  const usage = (filter: { days: number; jobId?: string; role?: string; worker?: string }): UsageSummary => usageSummary(ctx, filter);
  let stopped = 0;
  const handle = await createHttp(ctx, {
    queue,
    timers,
    routes: [...registry.routes],
    cards: [...registry.cards],
    slices: [...registry.slices],
    settingsSections: sections,
    views: { health, transport, transports: running, workers, usage },
    // The stop is counted and not made: the server of a test goes on answering.
    actions: {
      wake: () => undefined,
      stop: () => {
        stopped += 1;
      },
    },
    port: 0,
    lookMs: 20,
    pingMs: 80,
  });
  return { ctx, queue, timers, registry, transports, sections, handle, settings, health, transport, running, workers, usage, stops: () => stopped };
}

/** Makes a company with two roles and a pipeline and starts the page on it. */
export async function rig(t: TestContext, options: RigOptions = {}): Promise<Rig> {
  const world = makeWorld({
    roles: { roles: [ROLE, MANAGER] },
    pipelines: PIPELINE,
    files: { "company/roles/writer/charter.md": "# Writer\n\nRead, then write.\n" },
    ...options.world,
    company: { server: { port: 0 }, ...options.world?.company },
  });
  const { modules = [] } = options;
  let current: Wiring;
  try {
    current = await wire(world.ctx, modules, options);
  } catch (error) {
    // A server that was refused leaves its company closed: Windows removes no ledger that is open.
    await world.close();
    throw error;
  }
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      await current.handle.close();
      await world.close();
    })();
    return closing;
  };
  t.after(close);

  const context = (): CardContext => {
    const state = buildState(current.ctx, {
      queue: current.queue,
      timers: current.timers,
      settings: current.settings(),
      health: current.health(),
      transport: current.transport(),
      transports: current.running(),
      app: { pid: process.pid, startedAt: iso(current.ctx.clock()), uptimeSeconds: 0, root: current.ctx.root, version: VERSION },
      settingsSections: current.sections,
      slices: [...current.registry.slices],
      cards: [],
    });
    const slices = Object.fromEntries(Object.entries(state).filter(([key]) => !KERNEL_STATE_KEYS.includes(key)));
    return { ctx: current.ctx, state, slices, settingsSections: current.sections };
  };
  return {
    get world() {
      return world;
    },
    get ctx() {
      return current.ctx;
    },
    get queue() {
      return current.queue;
    },
    get timers() {
      return current.timers;
    },
    get registry() {
      return current.registry;
    },
    get transports() {
      return current.transports;
    },
    get sections() {
      return current.sections;
    },
    get handle() {
      return current.handle;
    },
    settings: () => current.settings(),
    health: () => current.health(),
    workers: () => current.workers(),
    usage: (filter) => current.usage(filter),
    stops: () => current.stops(),
    document: () => {
      const { state, slices } = context();
      return { state, slices };
    },
    context,
    render: () => {
      const given = context();
      return Object.fromEntries(
        (current.registry.cards.filter((card) => card.slot === "main") as MainCard[]).map((card) => [card.id, String(card.render(given))]),
      );
    },
    drawer: (kind, id) => {
      const card = current.registry.cards.find((one) => one.slot === "drawer" && one.kind === kind) as DrawerCard | undefined;
      if (card === undefined) return undefined;
      const item = card.load(current.ctx, id);
      return item === undefined ? undefined : { title: card.title(item), html: String(card.render({ ...context(), item })) };
    },
    get: (path) => request(current.handle.port, "GET", path),
    post: (path, body, token = current.handle.token) =>
      request(current.handle.port, "POST", path, { body, headers: token === null ? {} : { [current.ctx.company.tokenHeader]: token } }),
    state: async () => json(await request(current.handle.port, "GET", "/api/state")) as StateDocument,
    restart: async () => {
      await current.handle.close();
      current = await wire(world.reopen(), modules, options);
    },
    close,
  };
}
