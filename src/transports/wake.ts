// Waking a worker (§6.12). When company.json gives `commands.wake`, **Wake a worker** on the page and
// `POST /api/jobs/{id}/wake` run that command once for a job that waits for a worker. It is started as
// a headless transport starts its child — with no window and no shell, in the root, its placeholders
// filled — and then let go: nothing waits for it and nothing stops it, as the launcher lets the server
// go, because what it starts is a worker's session and must outlive the console. It leases nothing:
// the worker it wakes comes to the queue as any worker does. Without the command there is nothing to
// run, and the page shows no control.
import { spawn } from "node:child_process";
import { addEvent, ForemanError, iso, Refusal, tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { createQueue } from "../jobs/index.ts";
import type { Job } from "../jobs/index.ts";
import { readWakeCommand } from "./config.ts";
import type { Waker, WakeOptions, WakeWorker, Woke, Woken } from "./types.ts";

/** node:child_process `spawn`, and the child let go: what it started outlives the process which started it. */
const start: Waker = (file, args, options) => {
  const child = spawn(file, args, options);
  child.unref();
  let settle: { resolve(exit: { code: number | null }): void; reject(error: Error): void };
  const exited = new Promise<{ code: number | null }>((resolve, reject) => {
    settle = { resolve, reject };
  });
  // A program that could not be started is said by the system an instant after the call. The listener stays: an error nobody listens to would end the process.
  child.once("error", (error: Error) => settle.reject(error));
  child.once("exit", (code: number | null) => settle.resolve({ code }));
  return { pid: child.pid ?? null, exited };
};

/** A placeholder between braces, with a word inside. A brace that opens no word is a character of an argument, and is left alone. */
const BRACED = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
/** The most characters of the command an event keeps. */
const COMMAND_CHARS = 300;
/** The most characters of what the system said that an event keeps. */
const SAID_CHARS = 200;

/** What an error says, cut to `most` characters. */
function saidOf(error: unknown, most: number): string {
  const said = error instanceof Error ? error.message : String(error);
  return said.length > most ? `${said.slice(0, most - 1)}…` : said;
}

/** The job a worker is woken for: there, model work, and waiting for a worker. Throws Refusal (404, 409). */
function waiting(ctx: Ctx, id: string): Job {
  const job = createQueue(ctx).get(id);
  if (job === undefined) throw new Refusal(404, `no job ${id}`);
  if (job.kind === "todo") throw new Refusal(409, `${id} is a to-do: it waits for the operator, and no worker is woken for it`);
  if (job.status !== "queued") throw new Refusal(409, `${id} is ${job.status}, not queued: a worker is woken for a job that waits for one`);
  return job;
}

/** The command of the company with its placeholders filled for the job (§6.5.6): `{node}`, `{root}`, `{job}` and `{role}`. */
function commandOf(ctx: Ctx, job: Job, words: readonly string[]): string[] {
  const values = new Map<string, string>([
    ["node", process.execPath],
    ["root", ctx.root],
    ["job", job.id],
    ["role", job.role ?? ""],
  ]);
  return words.map((word) => word.replace(BRACED, (whole: string, name: string) => values.get(name) ?? whole));
}

/** One line of the log for the job (§6.24). The ledger may be closed by the time a command ends: then nothing is written. */
function event(ctx: Ctx, job: Job, message: string, data: Record<string, unknown>): void {
  if (!ctx.ledger.isOpen) return;
  tx(ctx.ledger, () => addEvent(ctx.ledger, { at: iso(ctx.clock()), kind: "job.woken", message, jobId: job.id, runId: job.runId, data: { job: job.id, role: job.role, ...data } }));
}

/**
 * The wake command of the company as a function of a job's id; null when the company gives none. The
 * command is checked when the wake is made, by the rules of every command line, so that what is wrong
 * is refused where the company is opened and nothing is ever started with it. Throws ConfigError.
 */
export function wakeWorkerOf(ctx: Ctx, options: WakeOptions = {}): WakeWorker | null {
  const words = ctx.company.commands.wake;
  if (words === undefined) return null;
  const command: string[] = readWakeCommand(words);
  const spawnIt: Waker = options.spawn ?? start;
  const tick = options.tick ?? ((): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve)));
  return async (id: string): Promise<Woken> => {
    const job = waiting(ctx, id);
    const filled = commandOf(ctx, job, command);
    const line = filled.join(" ");
    let woke: Woke;
    try {
      woke = spawnIt(filled[0] ?? "", filled.slice(1), { cwd: ctx.root, env: { ...process.env }, windowsHide: true, shell: false, detached: true, stdio: "ignore" });
    } catch (error) {
      throw new ForemanError("wake.failed", `the wake command could not be started: ${saidOf(error, SAID_CHARS)}`);
    }
    // A program that cannot be started is said by the system a moment later, not by the call: the answer waits for that moment and no longer.
    let failure: unknown;
    let told = false;
    woke.exited.catch((error: unknown) => {
      failure = error;
      told = true;
    });
    await tick();
    if (told) throw new ForemanError("wake.failed", `the wake command could not be started: ${saidOf(failure, SAID_CHARS)}`);
    event(ctx, job, `${job.id} woken: ${line.length > COMMAND_CHARS ? `${line.slice(0, COMMAND_CHARS - 1)}…` : line}`, { pid: woke.pid });
    // How it ended is said when it ends badly, if the ledger is still open to hear of it. A start that failed after the answer was made is said the same way: a line "woken" is never left to say a session was opened where none was.
    woke.exited.then(
      ({ code }) => {
        if (code !== 0) event(ctx, job, `${job.id}: the wake command ended with code ${String(code)}`, { pid: woke.pid });
      },
      (error: unknown) => event(ctx, job, `${job.id}: the wake command could not be started: ${saidOf(error, SAID_CHARS)}`, { pid: woke.pid }),
    );
    return { pid: woke.pid };
  };
}
