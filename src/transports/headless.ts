// A headless transport (§6.12): the worker program that transports.json names, one child for a job and
// as many at a time as the file says. This is the loop that watches the queue; the attempt of one job
// is in attempt.ts, and the child itself in child.ts.
//
// The transport watches the queue and nothing calls it: it leases through `leaseNext` as any worker
// does, under its own id for a name, so the fairness rule holds for it too (§6.2.4). When several
// transports run, each leases by the roles it serves (§6.12), as the composition root says at every look.
import { resolve } from "node:path";
import { query } from "../core/index.ts";
import type { Job } from "../jobs/index.ts";
import { rolesServed } from "../roles/index.ts";
import type { NamesTransport } from "../roles/index.ts";
import { begin, endLeftovers, halt, isRunning } from "./attempt.ts";
import type { Run, Watching } from "./attempt.ts";
import type { HeadlessConfig, TransportDefinition, TransportDeps, TransportHandle, TransportServing, TransportState } from "./types.ts";

export const DEFAULT_TRANSPORT_LOOK_MS: number = 1000;
export const DEFAULT_LEASE_MARGIN_MS: number = 10000;

/** The jobs this transport leases, light: a look reads them all. */
const LEASED_HERE = "SELECT id, attempts, leaseUntil, cancelRequested FROM jobs WHERE status = 'leased' AND leasedBy = ?";

/**
 * What the headless transport `id` leases, of the roles as they are (§6.12): the jobs of the roles it
 * serves, and no other's. One that is not in force takes the roles that name it alone. The one in
 * force takes every role but those that name another transport: they are that transport's, whether
 * it runs or not, for a role's naming must mean the same whatever is in force.
 */
export function servingOf(roles: readonly (NamesTransport & { readonly id: string })[], id: string, inForce: string): TransportServing {
  const mine = new Set(rolesServed(roles, id, inForce));
  if (id !== inForce) return { roles: [...mine] };
  const elsewhere = roles.filter((role) => !mine.has(role.id)).map((role) => role.id);
  return elsewhere.length === 0 ? {} : { exceptRoles: elsewhere };
}

export function createHeadlessTransport(config: HeadlessConfig): TransportDefinition {
  return { id: config.id, title: config.title, start: (deps) => watch(deps, config) };
}

/** Watches the queue for `config` until it is stopped, and gives what stops it. */
function watch(deps: TransportDeps, config: HeadlessConfig): TransportHandle {
  const { ctx, queue } = deps;
  const log = deps.log ?? ((line: string): void => { process.stderr.write(`${line}\n`); });
  const lookMs = deps.lookMs ?? DEFAULT_TRANSPORT_LOOK_MS;
  const marginMs = deps.marginMs ?? DEFAULT_LEASE_MARGIN_MS;
  const runs = new Map<string, Run>();
  let stopping = false;
  let looking = false;
  let again = false;
  let wakeUp: (() => void) | undefined;
  let complaint: string | undefined;
  let lastExit: TransportState["lastExit"] = null;
  let lastError: string | null = null;

  /** One line of the transport's log. A log that cannot be written changes nothing: an attempt is not ended twice over it. */
  const say = (line: string): void => {
    try {
      log(`transport ${config.id}: ${line}`);
    } catch {
      // The log is no part of what is kept.
    }
  };

  const watching: Watching = {
    ctx,
    queue,
    config,
    cwd: resolve(ctx.root, config.cwd),
    env: deps.env ?? process.env,
    spawn: deps.spawn,
    log: say,
    exited: (exit) => {
      lastExit = exit;
    },
    errored: (reason) => {
      lastError = reason;
    },
  };

  /** A job that was leased starts its attempt. It is spoken for before anything is started, so that no look starts a second child for it. */
  function start(job: Job): void {
    const run = begin(watching, job, marginMs);
    runs.set(job.id, run);
    // Its own entry alone is taken out: a later attempt of the same job may have begun meanwhile.
    void run.done.then(() => {
      if (runs.get(job.id) === run) runs.delete(job.id);
    });
  }

  /** One look (§6.12, step 2): the children are looked at, and the free places are filled. */
  function pass(): void {
    const moment = ctx.clock();
    const held = new Map(query(ctx.ledger, LEASED_HERE, [config.id]).map((row) => [String(row.id), row]));
    for (const run of runs.values()) {
      if (!isRunning(run) || run.halted !== null) continue;
      const row = held.get(run.job.id);
      const still = row !== undefined && Number(row.attempts) === run.attempt && row.leaseUntil === run.job.leaseUntil;
      if (still && row.cancelRequested === 1) halt(run, "cancel");
      // No child outlives the lease of its job, be the job gone from it already: the lease bounds the attempt (§6.2.5).
      else if (!(moment < run.lastMoment)) halt(run, "lease");
    }
    // While fewer than `concurrency` children run, the next ready job is leased as a worker named by the transport. What it may lease was looked up once for this look (§6.12): the roles may have changed since the last.
    const serving = deps.serving?.() ?? {};
    const running = (): number => [...runs.values()].filter(isRunning).length;
    while (!stopping && running() < config.concurrency) {
      const job = queue.leaseNext({ worker: config.id, ...serving });
      if (job === null) break;
      start(job);
    }
  }

  /** Says a look that failed. The same fault is said once, and not again at every look until another comes. */
  function complain(error: unknown): void {
    const said = error instanceof Error ? error.message : String(error);
    if (said === complaint) return;
    complaint = said;
    lastError = said;
    say(`a look failed: ${said}`);
  }

  function look(): void {
    // A change a look makes is told at once by the queue, and comes back here while the look still runs (`onChange`): it is then made once more when this one is over, and never inside itself.
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    try {
      do {
        again = false;
        try {
          pass();
          complaint = undefined;
        } catch (error) {
          complain(error);
        }
      } while (again && !stopping);
    } finally {
      looking = false;
    }
  }

  /** The wait between two looks: the sleep the deps give, ended early by a stop. */
  function pause(ms: number): Promise<void> {
    return new Promise<void>((end) => {
      let over = false;
      const done = (): void => {
        if (over) return;
        over = true;
        wakeUp = undefined;
        end();
      };
      wakeUp = done;
      try {
        void Promise.resolve(deps.sleep?.(ms) ?? new Promise<void>((timer) => setTimeout(timer, ms))).then(done, done);
      } catch {
        done();
      }
    });
  }

  // What an earlier process left is ended before anything is leased (§6.12, step 1).
  endLeftovers(watching);
  const off = queue.onChange(look);
  const loop = (async (): Promise<void> => {
    // The first look comes at once: a job that waits is taken as the transport starts, and not a look later.
    look();
    while (!stopping) {
      // One turn of the event loop at least, whatever the sleep does: a sleep a test ends at once must not keep the exits of children and a stop from being seen.
      await new Promise<void>((turn) => setImmediate(turn));
      if (stopping) break;
      await pause(lookMs);
      look();
    }
    off();
  })();

  async function stop(): Promise<void> {
    if (!stopping) {
      stopping = true;
      // Every child, with what it started, and its attempt with it: the server that ran them is going.
      for (const run of runs.values()) halt(run, "stop");
      wakeUp?.();
    }
    await loop;
    await Promise.allSettled([...runs.values()].map((run) => run.done));
  }

  const state = (): TransportState => ({
    id: config.id,
    running: [...runs.values()]
      .filter(isRunning)
      .map((run) => ({ jobId: run.job.id, attempt: run.attempt, pid: run.child?.pid ?? null, startedAt: run.startedAt })),
    lastExit: lastExit === null ? null : { ...lastExit },
    lastError,
  });

  return { id: config.id, state, stop };
}
