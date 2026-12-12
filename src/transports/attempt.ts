// One job of a headless transport, from its lease to the end of its attempt (§6.12, steps 3 to 6): the
// prompt file, the program started with its placeholders filled, the wait for it, and the end. The
// loop that leases the jobs and looks at the children is in headless.ts.
//
// The prompt goes to the child through a file, never through the command line: it is long, and a
// command line is visible to every process. What the child writes is nobody's report. The report is a
// file, and `complete` checks it before anything is accepted (§6.2.8): a child that writes its files
// and exits leaves the report to the transport, and one that reports for itself, as its prompt says,
// is left alone.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now, query, Refusal, toRelative } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Job, Queue } from "../jobs/index.ts";
import { Tail, spawnChild } from "./child.ts";
import type { HeadlessConfig, SpawnOptions, SpawnedChild, Spawner, TransportState } from "./types.ts";

/** §6.2.13 cuts a reason to this many characters. The tail of a failed program is fitted to it here, from its end: a program says why it failed at the end. */
const REASON_CHARS = 500;
/** What ends the attempt of a job the server stopped during: a lease an earlier process left, or a stop that came while the child ran. */
export const STOPPED = "the server stopped during the job";
/** A word between braces in a command of the file: a placeholder. The file refused any other when it was read. */
const BRACED = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/** Why the transport itself stopped a child. The first cause is the one its attempt is failed for. */
export type Halt = "lease" | "stop" | "cancel";

/** How a child ended, as the spawner said: with a code (null when it was stopped), or not at all because the program could not be started. */
interface Exit {
  code: number | null;
  failure?: unknown;
}

/** One job while the transport runs it: from its lease to the end of its attempt. */
export interface Run {
  readonly job: Job;
  readonly attempt: number;
  readonly startedAt: string;
  /** The last moment the child may run: the lease of its job, less the margin (§6.12, step 4). */
  readonly lastMoment: number;
  readonly tail: Tail;
  child: SpawnedChild | null;
  /** The child is gone, by its own exit or because the transport stopped it. */
  gone: boolean;
  halted: Halt | null;
  /** Ends the wait for the child's own exit, once the transport has a cause to stop it. */
  ask: (() => void) | null;
  /** Resolves when the attempt is ended, whatever became of it. It never rejects. */
  done: Promise<void>;
}

/** What a transport that runs keeps for the attempt of one job. The loop in headless.ts makes it. */
export interface Watching {
  readonly ctx: Ctx;
  readonly queue: Queue;
  readonly config: HeadlessConfig;
  /** The folder the children are started in: the `cwd` of the file, under the root. */
  readonly cwd: string;
  /** What a child is given beside the `env` of the transport: `process.env` unless the composition root gave one. */
  readonly env: NodeJS.ProcessEnv;
  /** node:child_process `spawn` unless a test gave a fake. */
  readonly spawn: Spawner | undefined;
  /** The transport's log. */
  log(line: string): void;
  /** A child ended: its code and its last lines are kept, for the page and for health. */
  exited(exit: NonNullable<TransportState["lastExit"]>): void;
  /** An attempt was failed, or a lease that an earlier process left was ended: the reason is kept as the last error of the transport. */
  errored(reason: string): void;
}

function saidOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The command of the file with its placeholders filled (§6.5.6). */
function argumentsOf(config: HeadlessConfig, ctx: Ctx, job: Job, promptFile: string): string[] {
  const values = new Map<string, string>([
    ["node", process.execPath],
    ["root", ctx.root],
    ["promptFile", promptFile],
    ["prompt", job.prompt ?? ""],
    ["job", job.id],
  ]);
  return config.command.map((argument) => argument.replace(BRACED, (whole: string, word: string) => values.get(word) ?? whole));
}

/** The newest of the lines that fit in `most` characters, the oldest first, with "…" where older ones were left out. */
function newest(lines: readonly string[], most: number): string {
  // Room is left for the mark and a line break, so that what comes out is never longer than `most`.
  const room = Math.max(0, most - 2);
  const last = lines[lines.length - 1] ?? "";
  if (last.length > room) return `…${last.slice(last.length - room)}`;
  const kept = [last];
  let size = last.length;
  for (let index = lines.length - 2; index >= 0; index -= 1) {
    if (size + lines[index].length + 1 > room) break;
    kept.unshift(lines[index]);
    size += lines[index].length + 1;
  }
  return kept.length === lines.length ? kept.join("\n") : `…\n${kept.join("\n")}`;
}

/** A job that was leased starts its attempt, and its child. It never rejects. */
export function begin(watching: Watching, job: Job, marginMs: number): Run {
  const run: Run = {
    job,
    attempt: job.attempts,
    startedAt: now(watching.ctx),
    // A lease that cannot be read is no lease: such a child is stopped at the first look.
    lastMoment: (Date.parse(job.leaseUntil ?? "") || Number.NaN) - marginMs,
    tail: new Tail(),
    child: null,
    gone: false,
    halted: null,
    ask: null,
    done: Promise.resolve(),
  };
  run.done = attempt(watching, run);
  return run;
}

/** The transport itself ends the child of `run`, for `why`. Decided once: the first cause is the one the attempt is failed for. */
export function halt(run: Run, why: Halt): void {
  if (run.gone || run.halted !== null) return;
  run.halted = why;
  run.ask?.();
}

/** Whether the child of `run` takes a place: one whose attempt is being ended no longer does. */
export const isRunning = (run: Run): boolean => run.child !== null && !run.gone;

/** §6.12, step 1: every job leased under the transport's id with no child here is failed. One serve process runs for a company, so the lease can only be a leftover. */
export function endLeftovers(watching: Watching): void {
  const { ctx, queue } = watching;
  for (const row of query(ctx.ledger, "SELECT id FROM jobs WHERE status = 'leased' AND leasedBy = ?", [watching.config.id])) {
    const id = String(row.id);
    try {
      queue.fail(id, STOPPED);
      watching.errored(STOPPED);
      watching.log(`${id}: a lease that an earlier process left is ended, and the job goes back to the queue: ${STOPPED}`);
    } catch (error) {
      watching.log(`${id}: a lease that an earlier process left could not be ended: ${saidOf(error)}`);
    }
  }
}

/** Whether `job` is still the attempt `run` leased: leased to this transport, and under the lease it was leased with. */
function holds(job: Job | undefined, run: Run, worker: string): job is Job {
  return job !== undefined && job.status === "leased" && job.attempts === run.attempt && job.leaseUntil === run.job.leaseUntil && job.leasedBy === worker;
}

async function attempt(watching: Watching, run: Run): Promise<void> {
  const { ctx, queue, config } = watching;
  const id = run.job.id;
  const named = `the worker program "${config.title}"`;
  const reasonOf = (halt: Halt): string =>
    halt === "stop" ? STOPPED : halt === "lease" ? `${named} ran past its lease and was stopped` : `${named} was stopped: the operator cancelled the job`;

  /** Fails the attempt with `reason`, unless another hand ended it first: an attempt is never spent twice. */
  function fail(reason: string): void {
    if (!holds(queue.get(id), run, config.id)) {
      watching.log(`${id} attempt ${run.attempt}: the job is ${queue.get(id)?.status ?? "gone"} already, and its attempt is not spent twice`);
      return;
    }
    watching.errored(reason);
    try {
      queue.fail(id, reason);
    } catch (error) {
      // A job the operator cancelled is ended `cancelled` by this call, and answered with its refusal (§6.2.8): that is the end that was wanted.
      if (error instanceof Refusal && !holds(queue.get(id), run, config.id)) return;
      throw error;
    }
    watching.log(`${id} attempt ${run.attempt}: ${reason.split("\n")[0]}`);
  }

  /** §6.12, step 5: the child is gone, and the attempt is ended by what happened. */
  async function end(code: number | null): Promise<void> {
    const job = queue.get(id);
    if (!holds(job, run, config.id)) {
      // The job left `leased`, or this attempt: the child reported for itself, as its prompt said, or another hand ended the lease.
      watching.log(`${id} attempt ${run.attempt}: the job is ${queue.get(id)?.status ?? "gone"} already: nothing more to end`);
      return;
    }
    if (run.halted !== null || job.cancelRequested) {
      // An attempt of a job the operator cancelled ends `cancelled`, however the child ended (J7).
      fail(reasonOf(run.halted ?? "cancel"));
      return;
    }
    if (code !== 0) {
      const lines = run.tail.lines();
      const said = code === null ? `${named} was stopped from outside` : `${named} exited with code ${code}`;
      fail(lines.length === 0 ? `${said}: it wrote nothing` : `${said}: ${newest(lines, REASON_CHARS - said.length - 2)}`);
      return;
    }
    try {
      // The child wrote the files and left the report to the transport: code checks them before the job is accepted (§6.2.8).
      await queue.complete(id, job.writes[0]);
    } catch (error) {
      // Not accepted, and the refusal names what to fix: the attempt is failed with it, and the next one reads why.
      fail(saidOf(error));
    }
  }

  /** §6.12, step 3: the prompt file, and the program started with its placeholders filled. Null when the child could not be started and the attempt was failed here. */
  function startChild(): Promise<Exit> | null {
    const promptFile = join(ctx.paths.prompts, `${id}-${run.attempt}.txt`);
    try {
      mkdirSync(ctx.paths.prompts, { recursive: true });
      writeFileSync(promptFile, run.job.prompt ?? "", "utf8");
    } catch (error) {
      fail(`the prompt file "${toRelative(ctx.root, promptFile)}" could not be written: ${saidOf(error)}`);
      return null;
    }
    // Whatever the spawner is, it is called with no window and no shell: a fake sees them too.
    const options: SpawnOptions = { cwd: watching.cwd, env: { ...watching.env, ...config.env }, windowsHide: true, shell: false };
    const spawner: Spawner = watching.spawn ?? ((file, args, given) => spawnChild(file, args, given, run.tail));
    // The program is filled as its arguments are: `{node}` stands in the first place as well.
    const [toStart, ...args] = argumentsOf(config, ctx, run.job, promptFile);
    let child: SpawnedChild;
    try {
      child = spawner(toStart ?? "", args, options);
    } catch (error) {
      fail(`${named} could not be started: ${saidOf(error)}`);
      return null;
    }
    run.child = child;
    watching.log(`${id} attempt ${run.attempt}: the program started (pid ${child.pid ?? "none"})`);
    // A program that could not be started is said by the spawner as a rejection. To the transport it is one way a child ended, and no fault of its own.
    return child.exited.then(
      ({ code }): Exit => ({ code }),
      (error: unknown): Exit => ({ code: null, failure: error }),
    );
  }

  try {
    const exit = startChild();
    if (exit !== null) {
      const asked = new Promise<null>((answer) => {
        run.ask = () => answer(null);
      });
      const first = await Promise.race([exit, asked]);
      run.ask = null;
      let outcome: Exit;
      if (first === null) {
        // The transport's cause came first (§6.12): the child is stopped with everything it started, by its pid and never by its name, and what is waited for now is that it is gone.
        try {
          run.child?.kill();
        } catch (error) {
          watching.log(`${id} attempt ${run.attempt}: the program could not be stopped: ${saidOf(error)}`);
        }
        outcome = await exit;
      } else {
        outcome = first;
      }
      run.gone = true;
      if (outcome.failure !== undefined) {
        // The program could not be started. No child ran, so there is no exit to keep: the attempt is failed with what the system said, which names the program.
        fail(`${named} could not be started: ${saidOf(outcome.failure)}`);
        return;
      }
      watching.exited({ jobId: id, code: outcome.code, at: now(ctx), tail: run.tail.text() });
      await end(outcome.code);
    }
  } catch (error) {
    // An end that went wrong. The attempt is failed with what was said, so that nobody waits for a lease to run out unnoticed.
    try {
      fail(run.halted === null ? `${named} ended, and its attempt could not be ended as planned: ${saidOf(error)}` : reasonOf(run.halted));
    } catch (left) {
      // The ledger refused the end. The attempt is left to its lease, which is ended when it runs out (§6.2.7).
      watching.log(`${id} attempt ${run.attempt}: the attempt could not be ended, and ends when its lease runs out: ${saidOf(left)}`);
    }
  }
}
