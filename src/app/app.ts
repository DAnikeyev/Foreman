// The composition root (§7.13): the one place that knows every area. It opens the company, makes
// every registry, builds each area on the registries it needs, and lets the modules register into
// them: the kernel's own first, then those a caller gives, then the company's files. No other file
// knows two areas together, and no kernel file imports a module (§4): what a module may use is handed
// to it here.
//
// An app that is refused leaves nothing behind. Its ledger is closed before the error gets out, for
// Windows lets a file go only when nothing holds it.

import { closeCtx, openCtx } from "../core/index.ts";
import type { SettingsSection } from "../core/index.ts";
import { createQueue, createValidatorRegistry, QUEUE_SETTINGS } from "../jobs/index.ts";
import type { AcceptStep, Queue, ValidatorRegistry } from "../jobs/index.ts";
import { createModuleRegistry, KERNEL_MODULES } from "../modules/index.ts";
import type { ModuleRegistry } from "../modules/index.ts";
import { createEngine, createHookRegistry, createStepRegistry, DEFAULT_STALE_MS, routineTimer } from "../pipeline/index.ts";
import type { Engine, HookRegistry, StepRegistry } from "../pipeline/index.ts";
import { createReportHandlers, createRoles, reportProtocol, roleTimers } from "../roles/index.ts";
import type { ReportHandlerRegistry, Roles } from "../roles/index.ts";
import { createTimers } from "../timers/index.ts";
import type { Timers } from "../timers/index.ts";
import { createBridgeTransport, createHeadlessTransport, createTransportRegistry, createWorkerSteps, loadTransports, transportSettings, wakeWorkerOf, WORKER_SETTINGS, writesAreChecked } from "../transports/index.ts";
import type { TransportRegistry, WakeWorker, WorkerSteps } from "../transports/index.ts";
import { registerCompanyModules } from "./loader.ts";
import type { App, AppOptions } from "./types.ts";

/**
 * What `openApp` made that `App` does not show, and what only a server on this app needs (§7.13): the
 * pid the engine writes and the server says of itself, what health is given of a gone owner, the
 * worker steps, and the sections the company's modules added. And what runs on the app, so that
 * `close()` stops it before the ledger closes. Kept by the app; read by serve.ts and wiring.ts.
 */
export interface Parts {
  /** `AppOptions.pid`, else the process's: the one the engine writes as the owner of a run. */
  readonly pid: number;
  /** How old a heartbeat makes the owner of a run gone, as the engine was given it (§6.3.5). */
  readonly staleMs: number;
  /** Whether a pid is alive, as the engine was given it; undefined says the machine decides. */
  readonly alive: ((pid: number) => boolean) | undefined;
  readonly workers: WorkerSteps;
  /** The settings sections of the company's modules alone, in their order (§7.13, `extensions`). */
  companySections(): SettingsSection[];
  /** What a server that runs on this app leaves to `close()`: its stop, awaited before the ledger closes. */
  readonly running: Set<() => Promise<void>>;
}

const PARTS = new WeakMap<App, Parts>();

/** What `openApp` kept for this app. Throws when the app was not made by it. */
export function partsOf(app: App): Parts {
  const parts = PARTS.get(app);
  if (parts === undefined) throw new TypeError("this app was not made by openApp");
  return parts;
}

export async function openApp(root: string, options?: AppOptions): Promise<App> {
  const given = options ?? {};
  const ctx = openCtx(root, { clock: given.clock });
  try {
    // 2. Every registry first: each area is built on the ones it needs, and the modules register into them all (§7.13).
    const validators: ValidatorRegistry = createValidatorRegistry();
    const reportHandlers: ReportHandlerRegistry = createReportHandlers();
    const steps: StepRegistry = createStepRegistry();
    const hooks: HookRegistry = createHookRegistry();
    const transports: TransportRegistry = createTransportRegistry();
    // The bridge is built in and comes first; then one transport for each entry of transports.json (§6.12).
    transports.add(createBridgeTransport());
    for (const config of loadTransports(ctx)) transports.add(createHeadlessTransport(config));
    // The wake command of company.json is checked as a transport's command is (§6.12): what is wrong refuses the app here, before anything runs.
    const wakeWorker: WakeWorker | null = wakeWorkerOf(ctx);

    // 3. The queue, with the validators and the report protocol as its accept step. The protocol needs the queue
    //    and the queue needs the protocol: the step is bound once the queue is there, before any report can come.
    //    The write-set check is a setting of the worker's section (§6.23), read from the ledger at each use.
    const acceptSteps: AcceptStep[] = [];
    const queue: Queue = createQueue(ctx, { validators, acceptSteps, checkWrites: () => writesAreChecked(ctx.ledger) });
    acceptSteps.push(reportProtocol(reportHandlers, queue));

    // 4. The timers, the roles, the engine and the worker steps. The queue reads its limits from the settings at each use (D49).
    const timers: Timers = createTimers(ctx);
    const roles: Roles = createRoles(ctx);
    const engine: Engine = createEngine(ctx, {
      queue,
      steps,
      hooks,
      lookMs: given.lookMs,
      heartbeatMs: given.heartbeatMs,
      staleMs: given.staleMs,
      pid: given.pid,
      alive: given.alive,
    });
    const workers: WorkerSteps = createWorkerSteps(ctx, queue);

    // 5. The module registry. The kernel's three sections stand first, in the order of §6.23; a module's are added after them.
    const kernel: SettingsSection[] = [transportSettings((id) => transports.ids().includes(id)), QUEUE_SETTINGS, WORKER_SETTINGS];
    const sections: SettingsSection[] = [...kernel];
    const modules: ModuleRegistry = createModuleRegistry({
      addSettings: (section) => sections.push(section),
      addTimer: (definition) => timers.register(definition),
      addStep: (definition) => steps.add(definition),
      addValidator: (role, validate) => validators.set(role, validate),
      addReportHandler: (handler) => reportHandlers.register(handler),
      addTransport: (definition) => transports.add(definition),
      addHooks: (owner, owned) => hooks.add(owner, owned),
    });

    // 6. The kernel's modules, then those of the options, then the company's files, in the order of company.json.
    for (const module of KERNEL_MODULES) modules.register(module);
    for (const module of given.modules ?? []) modules.register(module);
    await registerCompanyModules(ctx, modules);

    // 7. The timers of the roles and of the routine. A row that is there keeps the operator's spec and its switch (§6.4.7).
    for (const timer of roleTimers(ctx, roles, queue)) timers.register(timer);
    timers.register(routineTimer(ctx));

    const running = new Set<() => Promise<void>>();
    let closing: Promise<void> | undefined;
    const app: App = {
      ctx,
      company: ctx.company,
      env: given.env ?? process.env,
      queue,
      validators,
      timers,
      roles,
      engine,
      transports,
      modules,
      wakeWorker,
      settingsSections: () => [...sections],
      following: () => engine.following(),
      close: (): Promise<void> =>
        (closing ??= (async () => {
          // What runs is stopped first, the last started first: a server that went on with a closed ledger would answer errors for ever.
          const faults: unknown[] = [];
          for (const stop of [...running].reverse()) {
            try {
              await stop();
            } catch (error) {
              faults.push(error);
            }
          }
          closeCtx(ctx);
          if (faults.length > 0) throw faults[0];
        })()),
    };
    PARTS.set(app, {
      pid: given.pid ?? process.pid,
      // The engine's own values: health must judge a gone owner as the engine does, or it would say a run is ownerless that the engine follows (§6.20).
      staleMs: given.staleMs ?? DEFAULT_STALE_MS,
      alive: given.alive,
      workers,
      companySections: () => sections.slice(kernel.length),
      running,
    });
    return app;
  } catch (error) {
    // Nothing stays open of an app that was refused (§7.13): what was written is what `openApp` always writes, a timer that was not registered yet.
    closeCtx(ctx);
    throw error;
  }
}
