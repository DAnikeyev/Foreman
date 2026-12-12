// The finding of every code `assessHealth` makes (§6.20): one function a code, with the message and the
// fix the table gives it. A code makes at most one finding, and where several things are wrong under one
// code the oldest is named: a person is told one thing to do, and where to look.
import type { Ctx } from "../core/index.ts";
import { fillCommand } from "../core/index.ts";
import { finding } from "./codes.ts";
import { minutes, moment } from "./reads.ts";
import type { ConfigError } from "../core/index.ts";
import type { ErroredTimer, FailedTask, LostLease, RunRow, StageRow, StuckLease } from "./reads.ts";
import type { Finding, HealthInput, TransportReport } from "./types.ts";

const MINUTE = 60_000;
/** A reason is cut to this many characters (§6.2.13), and so is what a child wrote before it ended. */
const SAID_CHARS = 500;

/** What a column says; when nothing was written, that is said too, and not "null". */
function said(value: string | null): string {
  return value === null || value === "" ? "nothing was said" : value;
}

function cut(text: string, most: number): string {
  return text.length > most ? text.slice(0, most) : text;
}

/** A job that is ready, as far as this file looks at it. */
export interface Waiting {
  id: string;
  title: string;
  /** When it became ready; null when the job is not ready now. */
  availableAt: string | null;
}

// ---- config, transport ----

/** A config file that cannot be read or fails its rules: the reader's own message, which names the file and the field. */
export function invalidConfig(error: ConfigError): Finding {
  return finding("config.invalid", error.message, "Fix the file the message names.");
}

/** The transport in force is registered nowhere. The list is what the registry has, `bridge` first. */
export function unknownTransport(id: string, registered: readonly string[], cli: string): Finding {
  return finding(
    "transport.unknown",
    `The transport "${id}" is not registered; the registered ones are ${registered.join(", ") || "none"}.`,
    `${cli} settings set transport '{"id":"bridge"}'`,
  );
}

/**
 * `{workerCommand}` of §6.20: `commands.worker` of the company file as a prompt shows it, with no
 * worker named yet (§6.5.3). No command string is written in the kernel.
 */
export function workerCommand(ctx: Ctx): string {
  return fillCommand(ctx.company.commands.worker, { cli: ctx.company.cli }, "company/config/company.json: commands.worker");
}

/**
 * The last child of a transport ended with a code other than 0. Several transports may run (§6.12):
 * one finding a code, and the exit that ended first is the one named. A child the transport stopped
 * itself carries no code: its attempt is failed on the job, with a reason of its own.
 */
export function transportFailed(transports: readonly TransportReport[]): Finding | undefined {
  const failed = transports.flatMap((transport) =>
    transport.lastExit === null || transport.lastExit.code === null || transport.lastExit.code === 0 ? [] : [{ id: transport.id, exit: transport.lastExit }],
  );
  // An exit whose moment cannot be read is named last: one that can be is known to be the older.
  const at = (exit: TransportReport["lastExit"]): number => moment(exit?.at) ?? Number.MAX_SAFE_INTEGER;
  const first = failed.sort((a, b) => at(a.exit) - at(b.exit) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  if (first === undefined) return undefined;
  const tail = first.exit.tail.trim();
  return finding(
    "transport.failed",
    `The worker program "${first.id}" exited with code ${first.exit.code} at ${first.exit.at}: ${tail === "" ? "it wrote nothing" : cut(tail, SAID_CHARS)}.`,
    "Run its command by hand from the root.",
  );
}

/** A role names a transport that the server here did not start (§6.12): nothing leases the jobs of that role. The transports are read when the server starts, so it is one named after that. */
export function unstartedTransport(role: string, transport: string, cli: string): Finding {
  return finding(
    "transport.unstarted",
    `Role ${role} names the transport "${transport}", which the server did not start: the transports a role names are read when the server starts.`,
    `Restart the server: ${cli} stop, then ${cli} start`,
  );
}

// ---- the workers and the queue ----

export interface Nobody {
  id: string;
  title: string;
  /** When the job became ready. */
  since: string;
  /** Whole minutes it has waited. */
  minutes: number;
}

/**
 * The rule of `worker.absent` and of the to-do of the sweep (§6.20), in one place: the job has waited
 * `idleMinutes` or more, and no worker visited since it became ready. A visit at the very moment it
 * became ready counts as made since: a worker was there, and did not take it for a reason of its own.
 * A wait that cannot be counted is no wait, as far as this says.
 */
export function nobodyCame(job: Waiting | undefined, lastVisitAt: string | null, idleMinutes: number, nowMs: number): Nobody | null {
  if (job === undefined || job.availableAt === null) return null;
  const readyAt = Date.parse(job.availableAt);
  const waitedMs = nowMs - readyAt;
  if (!(waitedMs >= idleMinutes * MINUTE)) return null;
  const visited = moment(lastVisitAt);
  if (visited !== null && visited >= readyAt) return null;
  return { id: job.id, title: job.title, since: job.availableAt, minutes: minutes(waitedMs) };
}

/** No worker came for the oldest ready job since it became ready, for `idleMinutes` or more. */
export function absentWorker(nobody: Nobody | null, command: string): Finding | undefined {
  if (nobody === null) return undefined;
  return finding(
    "worker.absent",
    `No worker has come for ${nobody.minutes} min: ${nobody.id} (${nobody.title}) has waited since ${nobody.since}.`,
    `Start a worker: ${command}`,
  );
}

/** The oldest ready job has waited half of `idleMinutes` or more: said while there is still time, with when a worker came last. */
export function overdueWorker(job: Waiting | undefined, lastVisitAt: string | null, idleMinutes: number, nowMs: number, command: string): Finding | undefined {
  if (job === undefined || job.availableAt === null) return undefined;
  const waitedMs = nowMs - Date.parse(job.availableAt);
  if (!(waitedMs >= (idleMinutes * MINUTE) / 2)) return undefined;
  const visited = moment(lastVisitAt);
  // A visit dated ahead of now, because the clock was set back, was not long ago: the span stops at zero.
  const last = visited === null ? "never" : `${minutes(Math.max(0, nowMs - visited))} min ago`;
  return finding("worker.overdue", `The oldest ready job ${job.id} has waited ${minutes(waitedMs)} min; the last worker visit was ${last}.`, `Start a worker: ${command}`);
}

/** A lease that ran out more than a minute ago is still `leased`: the sweep of the server is not running. */
export function stuckJob(lease: StuckLease | undefined, cli: string): Finding | undefined {
  if (lease === undefined) return undefined;
  return finding(
    "job.stuck",
    `${lease.id} is with ${lease.leasedBy ?? "nobody"} but its lease ran out at ${lease.leaseUntil}: nothing sweeps the queue.`,
    `Start the server: ${cli} start`,
  );
}

/** An attempt ended `lease-expired` in the last hour: a worker took the job and did not report. */
export function leaseLost(lost: LostLease | undefined): Finding | undefined {
  if (lost === undefined) return undefined;
  return finding(
    "job.lease-lost",
    `${lost.jobId} (${lost.title}) lost its lease: ${lost.worker} took it and did not report in ${lost.minutes} min.`,
    `Read the job in the drawer: ${lost.worker} may have died.`,
  );
}

/** A task is `failed`: out of attempts, on the board until the operator retries or cancels it (§6.2.6). */
export function taskFailed(task: FailedTask | undefined, cli: string): Finding | undefined {
  if (task === undefined) return undefined;
  return finding("job.failed", `${task.id} (${task.title}) failed after ${task.attempts} attempts: ${said(task.error)}.`, `Read it in the drawer, then: ${cli} job retry ${task.id}`);
}

/** To-dos are open: the operator is told how many, and since when the oldest. */
export function todosOpen(open: { n: number; oldest: string } | undefined, cli: string): Finding | undefined {
  if (open === undefined) return undefined;
  return finding("todo.open", `${open.n} to-do(s) wait for you; the oldest since ${open.oldest}.`, `Open the page, or: ${cli} job list --kind todo`);
}

/** A role has no validator of its own: only the built-in check looks at what it writes (§6.8). */
export function noValidator(role: string | undefined): Finding | undefined {
  if (role === undefined) return undefined;
  return finding("role.no-validator", `Role ${role} has no validator of its own: only "the file exists and is not empty" is checked.`, "Register one in a company module.");
}

// ---- the runs ----

/** Whether a pid is alive, as the machine says (§6.3.5): `process.kill(pid, 0)` signals nothing. It refuses with ESRCH when no process has the pid, and with EPERM for one another user owns, which is alive. */
function living(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "EPERM";
  }
}

/** Who says whether a pid is alive: the machine, unless a test gives its own answer. */
export function aliveOf(input: Pick<HealthInput, "alive">): (pid: number) => boolean {
  return input.alive ?? living;
}

/**
 * Three ways of §6.3.5: the owner of a `running` run is gone when there is none, when no process has
 * its pid, or when its heartbeat is `staleMs` old. A heartbeat never written is older than any limit,
 * and a pid that no process can run under is no owner. The fourth way, a run that says the pid of
 * this very process, is the engine's alone: the pid a process gives its runs is not in `HealthInput`
 * (it is not always `process.pid`: the app is given its pid), and an engine that is up takes such a
 * run up at its next look.
 */
export function ownerGone(run: RunRow, nowMs: number, staleMs: number, alive: (pid: number) => boolean): boolean {
  const owner = run.owner;
  if (owner === null || !Number.isInteger(owner) || owner <= 0) return true;
  if (!alive(owner)) return true;
  const beat = moment(run.heartbeatAt);
  return beat === null || nowMs - beat >= staleMs;
}

/** A run is `running` but its owner is gone, and no server here follows it. */
export function ownerlessRun(run: RunRow | undefined, cli: string): Finding | undefined {
  if (run === undefined) return undefined;
  return finding(
    "run.ownerless",
    `Run ${run.id} is marked running but its owner is gone (pid ${run.owner === null ? "none" : String(run.owner)}, last heartbeat ${run.heartbeatAt ?? "never"}).`,
    `Start the server and it resumes: ${cli} start`,
  );
}

/** The newest run is `failed`. `stage` is where it stopped: the stage that failed, or the first of the pipeline for a run refused at its claim (§6.3.11). */
export function runFailed(run: RunRow | undefined, stage: StageRow | undefined, cli: string): Finding | undefined {
  if (run === undefined || run.status !== "failed") return undefined;
  return finding("run.failed", `Run ${run.id} failed at stage ${stage?.name ?? "none"}: ${said(run.error)}.`, `${cli} run retry ${run.id}`);
}

/** A run is `waiting` at a gate: the operator is told at which stage, and since when (the stage's `startedAt`, §6.3.5). */
export function runWaiting(run: RunRow | undefined, stage: StageRow | undefined, cli: string): Finding | undefined {
  if (run === undefined) return undefined;
  return finding(
    "run.waiting",
    `Run ${run.id} waits for you at stage ${stage?.name ?? "none"} since ${stage?.startedAt ?? run.startedAt ?? run.createdAt}.`,
    `${cli} run continue ${run.id}, or ${cli} run reject ${run.id}`,
  );
}

/** A timer carries a `lastError`: its moment is spent, and the next one is the next chance (§6.4.3). */
export function timerErrored(timer: ErroredTimer | undefined, cli: string): Finding | undefined {
  if (timer === undefined) return undefined;
  return finding("timer.error", `Timer ${timer.id} failed at ${timer.failedAt}: ${timer.error}.`, `Fix the cause, then: ${cli} timer fire ${timer.id}`);
}
