// What `serve` runs (§6.21, §7.13): the server, and all that works under it. It listens before
// anything is started, so a port that is taken is found with nothing to undo; then the engine, the
// transports (the one in force, and every one a role names), the timers and the sweep start, in that
// order. A stop undoes them in the reverse order, each waited for, and the server goes first: nobody
// is answered half a stop. A start that fails on the way undoes what the steps before it started, so
// nothing is ever left running: no server, no child, no timer, no engine.
//
// The stop comes from three roads, `POST /api/stop`, a signal and `stop()` of the handle, and all
// three end in one place. The rows of the runs are left as they are: the next start of an engine
// takes a run up where it stood (§6.3.5).

import { addEvent, ConfigError, ForemanError, iso, loadCompany, readSettings, VERSION } from "../core/index.ts";
import type { Settings } from "../core/index.ts";
import { assessHealth, createHealthSweep } from "../health/index.ts";
import type { ConfigReader, Health, HealthInput } from "../health/index.ts";
import { createHttp } from "../http/index.ts";
import type { HttpHandle, HttpViews } from "../http/index.ts";
import { loadPipelines } from "../pipeline/index.ts";
import { createRoles, transportsInUse } from "../roles/index.ts";
import type { Role } from "../roles/index.ts";
import { loadTransports, servingOf, WORKER_SETTINGS } from "../transports/index.ts";
import type { TransportDefinition, TransportHandle, TransportState } from "../transports/index.ts";
import { usageSummary } from "../usage/index.ts";
import { partsOf } from "./app.ts";
import { serverOf } from "./launcher.ts";
import { removeServerFile, writeServerFile } from "./server-file.ts";
import type { App, ServeHandle, ServeOptions } from "./types.ts";

/** `worker.idleMinutes` as it is when the settings say nothing (§6.23). */
const IDLE_MINUTES = Number(WORKER_SETTINGS.fields.find((one) => one.key === "idleMinutes")?.default);

/**
 * The signals that stop the server as `POST /api/stop` does (§6.21): an interrupt, a term, and the
 * hang-up of a terminal that closes. Every worker program leads a session of its own (§6.12), so a
 * terminal's hang-up reaches the server alone: it stops, and stops its workers with it.
 */
const SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

/** The config files health reads (§6.20), each by the reader of its area: a wrong file is a finding there, never a throw. */
const CONFIGS: readonly ConfigReader[] = [
  { file: "company/config/company.json", read: (at) => void loadCompany(at.root) },
  { file: "company/config/roles.json", read: (at) => void createRoles(at).list() },
  { file: "company/config/pipeline.json", read: (at) => void loadPipelines(at) },
  { file: "company/config/transports.json", read: (at) => void loadTransports(at) },
];

/** What each handle gives when its server has stopped, however the stop was asked for: what the command line's `serve` awaits (§7.13). */
const STOPPED = new WeakMap<ServeHandle, Promise<void>>();

/** Resolves when the server of `handle` has stopped, however the stop was asked; rejects if its stop failed. A handle `startServe` did not make resolves at once. */
export function whenStopped(handle: ServeHandle): Promise<void> {
  return STOPPED.get(handle) ?? Promise.resolve();
}

/** What an error says, as a line of the log keeps it. */
function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What `serve` runs (§6.21). A server of the company that answers already refuses it; then it listens before anything is started: a port that is taken rejects it, and nothing is left running. A step that fails undoes what the steps before it started (§7.13). */
export async function startServe(app: App, options?: ServeOptions): Promise<ServeHandle> {
  const { ctx } = app;
  const parts = partsOf(app);
  const pid = parts.pid;
  const given = options ?? {};
  const sections = app.settingsSections();
  const startedAt = ctx.clock();

  // 0. One server for a company (§6.21): two would lease the same jobs, and on port 0 nothing else would say no.
  const already = await serverOf(ctx);
  if (already !== null) {
    throw new ForemanError("app.serve", `a server of this company already answers on port ${already.port}${already.pid === null ? "" : ` (process ${already.pid})`}: stop it first`);
  }

  // 1. The transports (§6.12, §6.23), read and found before anything listens (D83): they decide what is started under the server — the one in force, and every one a role names.
  const id = String(readSettings(ctx.ledger, sections).transport.id);
  let roles: Role[] = app.roles.list();
  const found = (one: string): TransportDefinition => {
    const definition = app.transports.get(one);
    if (definition === undefined) {
      throw new ConfigError(`the transport "${one}" is not registered; the registered ones are ${app.transports.ids().join(", ")}`);
    }
    return definition;
  };
  const definitions = transportsInUse(roles, id).map(found);

  /** The roles as they stand. A file that has become wrong is not guessed from: the last that could be read goes on serving, and health says what is wrong with the file (§6.20) — a fault of roles.json stops no work that goes on. */
  const rolesNow = (): Role[] => {
    try {
      roles = app.roles.list();
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
    }
    return roles;
  };

  /** What is wrong with the stored settings, when something is: said by health as a wrong file is, so that the page stays open to fix it (§6.20). */
  let wrong: ConfigError | null = null;
  /** The settings in force, or null when a stored value is wrong: what runs in the server goes on with the defaults, and health says what is wrong. */
  const settings = (): Settings | null => {
    try {
      const read = readSettings(ctx.ledger, sections);
      wrong = null;
      return read;
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      wrong = error;
      return null;
    }
  };
  const idleMinutes = (): number => Number(settings()?.worker.idleMinutes ?? IDLE_MINUTES);

  /** The transports while they run, the one in force first. Until they are started nothing is said of them: a request answered meanwhile is answered as a server answers where nothing runs. */
  const running = new Map<string, TransportHandle>();
  /** Whether the transports were started. Until then health is given none, as a command is given none: the server listens first, and a role that names a transport must not be said unstarted while it is still starting. */
  let transportsStarted = false;
  /** The state of the transport in force; until it is started, and after a stop, the state of one that runs nothing. */
  const inForce = (): TransportState => running.get(id)?.state() ?? { id, running: [], lastExit: null, lastError: null };
  /** The state of every transport that runs, the one in force first; until they are started, that of the one in force alone, as it is given by `inForce`. */
  const states = (): TransportState[] => (running.size === 0 ? [inForce()] : [...running.values()].map((one) => one.state()));

  const healthInput = (): HealthInput => {
    const inForce = settings();
    const fault = wrong;
    // A stored value that is wrong is said as a wrong file is (§6.20), under a name of its own: the page stays open to fix it.
    const configs: ConfigReader[] =
      fault === null
        ? [...CONFIGS]
        : [
            ...CONFIGS,
            {
              file: "the settings of the ledger",
              read: () => {
                throw fault;
              },
            },
          ];
    return {
      idleMinutes: Number(inForce?.worker.idleMinutes ?? IDLE_MINUTES),
      transportId: inForce === null ? null : String(inForce.transport.id),
      registeredTransports: app.transports.ids(),
      transport: running.get(id)?.state() ?? null,
      transports: transportsStarted ? states() : undefined,
      following: app.engine.following(),
      validated: app.validators.roles(),
      configs,
      staleMs: parts.staleMs,
      alive: parts.alive,
    };
  };
  const health = (): Health => assessHealth(ctx, healthInput(), app.modules.healthChecks);
  const views: HttpViews = {
    health,
    transport: inForce,
    transports: states,
    workers: () => parts.workers.list(),
    usage: (filter) => usageSummary(ctx, filter),
  };

  // 2. It listens now. From here on every step that is started is one to undo.
  const http: HttpHandle = await createHttp(ctx, {
    queue: app.queue,
    timers: app.timers,
    routes: [...app.modules.routes],
    cards: [...app.modules.cards],
    slices: [...app.modules.slices],
    settingsSections: sections,
    views,
    // Null when the company gives no wake command (§6.12): the row of a wake then refuses, and the page shows no control.
    wakeWorker: app.wakeWorker,
    actions: {
      wake: () => app.engine.wake(),
      stop: () => stop(),
    },
    port: given.port,
    token: given.token,
    lookMs: given.lookMs,
    pingMs: given.pingMs,
    pid,
    startedAt,
  });

  /** What was started (§7.13). Only what was started is ever stopped, so a stop is safe at every step of the start. */
  const started = { engine: false, timers: false, sweep: false, signals: false, file: false, event: false };
  let stopTimers: () => void = () => undefined;
  let stopSweep: () => void = () => undefined;
  const listeners: (() => void)[] = [];

  /** Says that the steps of the start are over, on either road: a stop asked before is kept waiting for that moment. */
  let settle: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  /** Says that the server has stopped, to whoever waits for it; or why it could not. */
  let tell: () => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const stopped = new Promise<void>((resolve, reject) => {
    tell = resolve;
    fail = reject;
  });
  let halting: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;

  /** The steps of the stop, in their order. A step that throws does not keep the others from being made; the first error is the one said. */
  async function undo(steps: (() => Promise<unknown> | unknown)[]): Promise<void> {
    let first: unknown;
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        first ??= error;
      }
    }
    if (first !== undefined) throw first;
  }

  /** Stops what was started (§7.13, step 7): the server first, then the reverse of the start. */
  async function halt(): Promise<void> {
    await undo([
      // No longer ours to answer: a second signal is the system's own again.
      () => {
        const at = started.signals;
        started.signals = false;
        if (at) for (const signal of SIGNALS) process.removeListener(signal, onSignal);
      },
      // The server closes and the streams end first (§6.21): what is left runs for nobody.
      () => http.close(),
      () => listeners.splice(0).forEach((off) => off()),
      () => {
        const at = started.sweep;
        started.sweep = false;
        if (at) stopSweep();
      },
      () => {
        const at = started.timers;
        started.timers = false;
        if (at) stopTimers();
      },
      // Their children are stopped by their handles, and none is left when this returns (§6.12). Every transport is stopped, even when the stop of one fails: one left looking would lease for a server that is gone. The first error is the one said.
      async () => {
        const started = [...running.values()];
        running.clear();
        const stopped = await Promise.allSettled(started.map((one) => one.stop()));
        const fault = stopped.find((one): one is PromiseRejectedResult => one.status === "rejected");
        if (fault !== undefined) throw fault.reason;
      },
      async () => {
        const at = started.engine;
        started.engine = false;
        if (at) await app.engine.stop();
      },
      // Its own file alone goes (§7.13): what another server wrote is that server's.
      () => {
        const at = started.file;
        started.file = false;
        if (at) removeServerFile(ctx, (file) => file.pid === pid && file.port === http.port && file.token === http.token);
      },
      () => {
        const at = started.event;
        started.event = false;
        if (at) addEvent(ctx.ledger, { at: iso(ctx.clock()), kind: "app.stopped", message: "serve stopped" });
      },
      () => {
        parts.running.delete(stop);
      },
    ]);
  }

  const haltOnce = (): Promise<void> =>
    (halting ??= halt().then(
      () => tell(),
      (error: unknown) => {
        fail(error);
        throw error;
      },
    ));
  /** What the three roads call. A second call does nothing, and gives the promise of the first. */
  const stop = (): Promise<void> => (stopping ??= settled.then(haltOnce));
  const onSignal = (): void => {
    void stop().catch((error: unknown) => process.stderr.write(`serve: the server could not be stopped (${said(error)})\n`));
  };
  parts.running.add(stop);

  try {
    // 3. What works under the server, in the order of §7.13.
    await app.engine.start();
    started.engine = true;
    // The one in force first. What a headless transport leases by role is asked of the roles as they stand at every look (§6.12).
    for (const definition of definitions) running.set(definition.id, definition.start({ ctx, queue: app.queue, env: app.env, serving: () => servingOf(rolesNow(), definition.id, id) }));
    transportsStarted = true;
    stopTimers = app.timers.start();
    started.timers = true;
    stopSweep = createHealthSweep(ctx, app.queue, { idleMinutes }).start();
    started.sweep = true;

    // 4. The page learns at once of a change made in this process (§6.17). A heartbeat and a line of a log are no change: the engine tells nothing of them.
    listeners.push(app.queue.onChange(http.changed), app.engine.onChange(http.changed), app.timers.onChange(http.changed));

    // 5. What the launcher reads (§6.21).
    writeServerFile(ctx, { pid, port: http.port, token: http.token, startedAt: iso(startedAt), root: ctx.root, version: VERSION });
    started.file = true;

    // 6. The event, and the signals: both stop the server as `POST /api/stop` does.
    addEvent(ctx.ledger, { at: iso(ctx.clock()), kind: "app.started", message: `serve started: pid ${pid}, port ${http.port}` });
    started.event = true;
    for (const signal of SIGNALS) process.on(signal, onSignal);
    started.signals = true;
  } catch (error) {
    // 8. What the steps before it started is undone first, as `stop()` does; the error gets out only then (D83).
    await haltOnce().catch(() => undefined);
    settle();
    throw error;
  }
  settle();
  const handle: ServeHandle = { url: http.url, port: http.port, token: http.token, pid, transport: id, stop };
  STOPPED.set(handle, stopped);
  return handle;
}
