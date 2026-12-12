// Health and doctor (§6.20): one function that reads the ledger and what runs, and says what is wrong
// and what to do about it. The page, the state document and the doctor all show this one reading. It
// writes nothing: it ends no lease and opens no to-do. What it cannot read itself, because pipeline,
// transports and usage are of the step of health, comes in `HealthInput`.
import type { Ctx } from "../core/index.ts";
import { ConfigError, isRecord, iso, samePath } from "../core/index.ts";
import { byCodes } from "./codes.ts";
import {
  absentWorker, aliveOf, invalidConfig, leaseLost, noValidator, nobodyCame, overdueWorker, ownerGone, ownerlessRun, runFailed, runWaiting,
  stuckJob, taskFailed, timerErrored, todosOpen, transportFailed, unknownTransport, unstartedTransport, workerCommand,
} from "./findings.ts";
import {
  erroredTimer, failedStageOf, failedTask, held, lostLease, minutes, newestRun, openTodos, readyJobs, roleTransports, ROLES_FILE, runCounts,
  runsWithStatus, stagesOf, stuckLease, timerCounts, visitors, waitingStageOf,
} from "./reads.ts";
import type { RoleTransport, RunRow, StageRow } from "./reads.ts";
import type { ConfigReader, Finding, Health, HealthCheck, HealthInput, TransportReport, TransportRun } from "./types.ts";
import { rolesServed, servingTransport } from "../roles/index.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A lease that ran out longer ago than this says that nothing sweeps the queue (§6.20, `job.stuck`). */
const UNSWEPT_MS = 60_000;

interface Configs {
  /** The first wrong config file of the list: a code makes one finding. */
  finding: Finding | undefined;
  /** The file of the roles is wrong: which roles there are is not guessed from it. */
  rolesWrong: boolean;
}

/**
 * Reads every config file through its reader. A wrong file is the finding `config.invalid`, never a
 * throw: the page must open for the operator to see what to fix. Nothing else is caught: an error that
 * is not a ConfigError is no wrong file (a locked ledger, for one), and gets out as it is.
 */
function readConfigs(ctx: Ctx, readers: readonly ConfigReader[]): Configs {
  const read: Configs = { finding: undefined, rolesWrong: false };
  for (const reader of readers) {
    try {
      reader.read(ctx);
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      read.finding ??= invalidConfig(error);
      if (samePath(reader.file, ROLES_FILE)) read.rolesWrong = true;
    }
  }
  return read;
}

/** What a check of a module answers: a message and a fix for each thing that is wrong. */
interface Answer {
  message: string;
  fix: string;
}

function isAnswer(one: unknown): one is Answer {
  return isRecord(one) && typeof one.message === "string" && one.message.trim() !== "" && typeof one.fix === "string" && one.fix.trim() !== "";
}

/**
 * The findings of the checks of the modules (§6.15), in the order of their registration, after every
 * finding of the kernel. A check that throws, or that does not answer as a check must, is one finding
 * of its own code: the health of a company must not go dark over the bug of a module, and whoever wrote
 * the check is told where to look.
 */
function moduleFindings(ctx: Ctx, checks: readonly HealthCheck[] | undefined): Finding[] {
  const found: Finding[] = [];
  for (const check of checks ?? []) {
    const broken = (what: string): void => {
      found.push({
        code: check.code,
        severity: check.severity,
        message: `The health check "${check.code}" did not answer as a check must: ${what}.`,
        fix: `Fix the check "${check.code}" in the module that registered it.`,
      });
    };
    let answer: unknown;
    try {
      answer = check.run(ctx);
    } catch (error) {
      broken(error instanceof Error ? error.message : String(error));
      continue;
    }
    if (!Array.isArray(answer) || !answer.every(isAnswer)) {
      broken("it gave something else than a list of { message, fix }");
      continue;
    }
    for (const one of answer as Answer[]) found.push({ code: check.code, severity: check.severity, message: one.message, fix: one.fix });
  }
  return found;
}

/** The state of the transport as it was given, copied: a reader of health does not reach the state of the transport itself through it. */
function reported(transport: TransportReport | null | undefined): TransportReport | null {
  if (transport === null || transport === undefined) return null;
  return { id: transport.id, lastExit: transport.lastExit === null ? null : { ...transport.lastExit }, lastError: transport.lastError };
}

/** "problem" with a problem, else "warning" with a warning, else "ok". */
function statusOf(findings: readonly Finding[]): Health["status"] {
  if (findings.some((one) => one.severity === "problem")) return "problem";
  return findings.some((one) => one.severity === "warning") ? "warning" : "ok";
}

const isFinding = (one: Finding | undefined): one is Finding => one !== undefined;

/** Never throws for a wrong config file: that is the finding "config.invalid". */
export function assessHealth(ctx: Ctx, input: HealthInput, checks?: readonly HealthCheck[]): Health {
  const { ledger } = ctx;
  // One moment for every statement, so that the counts and the findings are of the same now.
  const nowMs = ctx.clock();
  const at = iso(nowMs);
  const cli = ctx.company.cli;

  const config = readConfigs(ctx, input.configs);
  const ready = readyJobs(ledger, at);
  const oldest = ready[0];
  const workers = visitors(ledger);
  const command = workerCommand(ctx);

  let role: string | undefined;
  // The roles and the transport each names (§6.12): of a file that is right, for a wrong one is not guessed from.
  let roles: RoleTransport[] = [];
  if (!config.rolesWrong) {
    try {
      roles = roleTransports(ctx);
      role = roles.find((one) => !input.validated.includes(one.id))?.id;
    } catch (error) {
      // The file of the roles holds no JSON: a wrong config file like any other, said once, and its roles are not guessed from it.
      if (!(error instanceof ConfigError)) throw error;
      config.finding ??= invalidConfig(error);
    }
  }

  // A run that is followed here is not ownerless, whatever its row says: the engine of this process drives it (§6.3.5).
  const unfollowed = runsWithStatus(ledger, "running").filter((run) => !input.following.includes(run.id));
  const newest = newestRun(ledger);
  const failed: RunRow | undefined = newest !== undefined && newest.status === "failed" ? newest : undefined;
  const waiting = runsWithStatus(ledger, "waiting")[0];
  const stageOf = (run: RunRow | undefined, pick: (stages: readonly StageRow[]) => StageRow | undefined): StageRow | undefined =>
    run === undefined ? undefined : pick(stagesOf(ledger, run.id));

  // What runs under the server here (§6.12): the transport in force first, and every one a role names. A command gives none.
  const running: readonly TransportReport[] = input.transports ?? (input.transport === null ? [] : [input.transport]);
  const started = running.map((one) => one.id);
  const runs: TransportRun[] = running.flatMap((one, at) => {
    const report = reported(one);
    if (report === null) return [];
    return [{ ...report, inForce: at === 0, roles: rolesServed(roles, one.id, started[0] ?? null) }];
  });
  // A role whose transport nobody started here: its jobs are leased by nothing. Said by a server alone, and of a file that is right: a wrong one is the finding `config.invalid`.
  const unstarted =
    input.transports === undefined || config.rolesWrong
      ? undefined
      : roles.flatMap((one) => {
          const serves = servingTransport(one, started[0] ?? null);
          return serves !== null && !started.includes(serves) ? [unstartedTransport(one.id, serves, cli)] : [];
        })[0];

  const kernel = [
    config.finding,
    input.transportId !== null && !input.registeredTransports.includes(input.transportId)
      ? unknownTransport(input.transportId, input.registeredTransports, cli)
      : undefined,
    unstarted,
    absentWorker(nobodyCame(oldest, workers.lastVisitAt, input.idleMinutes, nowMs), command),
    overdueWorker(oldest, workers.lastVisitAt, input.idleMinutes, nowMs, command),
    stuckJob(stuckLease(ledger, iso(nowMs - UNSWEPT_MS)), cli),
    ownerlessRun(unfollowed.find((run) => ownerGone(run, nowMs, input.staleMs, aliveOf(input))), cli),
    leaseLost(lostLease(ledger, iso(nowMs - HOUR))),
    taskFailed(failedTask(ledger), cli),
    runFailed(failed, stageOf(failed, failedStageOf), cli),
    timerErrored(erroredTimer(ledger), cli),
    transportFailed(running),
    runWaiting(waiting, stageOf(waiting, waitingStageOf), cli),
    todosOpen(openTodos(ledger), cli),
    noValidator(role),
  ].filter(isFinding).sort(byCodes);

  const findings = [...kernel, ...moduleFindings(ctx, checks)];
  const waitedMs = oldest === undefined ? Number.NaN : nowMs - Date.parse(oldest.availableAt);
  return {
    status: statusOf(findings),
    findings,
    transport: reported(input.transport),
    transports: runs,
    queue: {
      ready: ready.length,
      ...held(ledger),
      // A wait that cannot be counted, because a hand wrote the moment, is shown as no wait.
      oldestReady: oldest === undefined ? null : { id: oldest.id, title: oldest.title, waitedMinutes: Number.isNaN(waitedMs) ? 0 : minutes(Math.max(0, waitedMs)) },
    },
    workers,
    runs: runCounts(ledger),
    timers: timerCounts(ledger, at),
  };
}
