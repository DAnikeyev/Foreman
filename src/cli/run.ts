// `runCli`: one command line, from its words to its one line (§6.18, §7.11). The root is resolved
// once; a context is opened for every command but `init`, with the clock of the machine, and closed
// before the command returns, so that a process ends by itself and nothing holds the ledger after it.
//
// Only this file prints. A command gives its line, or throws what went wrong, and the line that goes
// out is one in both cases: a JSON object with `ok`, and nothing else on stdout.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { closeCtx, ForemanError, NAME, openCtx, Refusal } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { createQueue } from "../jobs/index.ts";
import type { AcceptStep, Queue } from "../jobs/index.ts";
import { routineTimer } from "../pipeline/index.ts";
import { createReportHandlers, createRoles, reportProtocol, roleTimers } from "../roles/index.ts";
import type { Roles } from "../roles/index.ts";
import { createTimers } from "../timers/index.ts";
import type { Timers } from "../timers/index.ts";
import { createWorkerSteps, writesAreChecked } from "../transports/index.ts";
import type { WorkerSteps } from "../transports/index.ts";
import { noMore, read, ROOT, ROOT_USAGE } from "./args.ts";
import type { Arguments } from "./args.ts";
import { boardCommands } from "./board.ts";
import { digestCommands } from "./digest.ts";
import { help, lookup, unknownCommand, version } from "./commands.ts";
import { init } from "./init.ts";
import { codeOf, errorLine, messageOf, printed, processIo } from "./output.ts";
import type { Line } from "./output.ts";
import { runCommands } from "./runs.ts";
import { serveCommands } from "./serve.ts";
import { settingsCommands } from "./settings.ts";
import { statusCommands } from "./status.ts";
import { timerCommands } from "./timers.ts";
import type { CliDeps, CliIo, CommandDef, Extensions } from "./types.ts";
import { workerCommands } from "./worker.ts";

/** The one file that makes a folder a company (§6.18): without it only `init` works there. */
const COMPANY_FILE = "company/config/company.json";
/** The code of a ledger another process holds (§6.20): the one rejection `doctor` turns into a finding. */
const LOCKED = "ledger.locked";

/** What one command works with. The queue, the roles, the timers and the worker steps are made by the first command that asks for one, and once. */
export interface Scope {
  readonly ctx: Ctx;
  /** The root as it was resolved from the command line, the session or the working folder: what the wiring is given. */
  readonly root: string;
  /** Null when nothing is wired. */
  readonly deps: CliDeps | null;
  /**
   * What the company's modules add, and the transports registered there (§7.11, §7.13): awaited, as each of the
   * five is. Undefined when nothing is wired; rejects as `openApp` does.
   */
  extensions(): Promise<Extensions | undefined>;
  /**
   * The queue, with the report protocol as its accept step (§6.7). For the command that accepts a report it
   * takes what the company's modules add to an acceptance, which is read before the scope is made.
   */
  readonly queue: Queue;
  readonly roles: Roles;
  readonly timers: Timers;
  readonly workers: WorkerSteps;
}

/** A line, and what is awaited after it is printed: `serve` waits there for its server to stop. */
export interface Outcome {
  line: Line;
  after?: Promise<void>;
}

/** What a command does with the words after its name. It gives its line, or throws what went wrong. */
export type Handler = (scope: Scope, args: Arguments) => Line | Outcome | Promise<Line | Outcome>;

/** Made at the first ask, and once. */
function lazy<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

/**
 * `added` is what the company's modules add to the acceptance of a report (§6.8, §6.9), read for the
 * command that accepts one; undefined for every other command and when nothing is wired.
 */
function scopeOf(ctx: Ctx, root: string, deps: CliDeps | null, added: Extensions | undefined): Scope {
  const acceptSteps: AcceptStep[] = [];
  const queue = lazy((): Queue => {
    // The report protocol is the accept step here as it is in a server (§6.7), and what the company's modules
    // add to an acceptance is there with it: the validator of the job's role (§6.8), which the queue asks at
    // the acceptance, and a handler for a section of the report (§6.9), registered before the protocol runs.
    // They are there for the command that accepts a report, and for no other.
    const handlers = createReportHandlers();
    for (const handler of added?.reportHandlers() ?? []) handlers.register(handler);
    const made = createQueue(ctx, { validators: added?.validators(), acceptSteps, checkWrites: () => writesAreChecked(ctx.ledger) });
    acceptSteps.push(reportProtocol(handlers, made));
    return made;
  });
  const roles = lazy((): Roles => createRoles(ctx));
  const timers = lazy((): Timers => {
    const made = createTimers(ctx);
    // What a server registers at its start, from the same areas (§6.4.7): the routine and one timer a role. A row that is there keeps the operator's spec and its switch.
    made.register(routineTimer(ctx));
    for (const timer of roleTimers(ctx, createRoles(ctx), queue())) made.register(timer);
    return made;
  });
  const workers = lazy((): WorkerSteps => createWorkerSteps(ctx, queue()));
  return {
    ctx,
    root,
    deps,
    extensions: async () => extensionsOf(root, deps),
    get queue(): Queue {
      return queue();
    },
    get roles(): Roles {
      return roles();
    },
    get timers(): Timers {
      return timers();
    },
    get workers(): WorkerSteps {
      return workers();
    },
  };
}

/** The two commands that ask for nothing but the list and the name: `--root` alone is theirs to take. */
const plain = (line: Line): Handler => (_scope, args) => {
  noMore(args, 0);
  return line;
};

const HANDLERS: Readonly<Record<string, Handler>> = {
  help: plain(help()),
  version: plain(version()),
  ...workerCommands,
  ...serveCommands,
  ...boardCommands,
  ...digestCommands,
  ...timerCommands,
  ...runCommands,
  ...settingsCommands,
  ...statusCommands,
};

/** The root of the company (§6.18): `--root`, else `FOREMAN_ROOT`, else the working folder; absolute. */
function rootOf(args: Arguments): string {
  const given = args.values[ROOT];
  if (given !== undefined && given.trim() === "") throw new Refusal(400, `${ROOT} is needed: ${ROOT_USAGE}`);
  return resolve(given ?? (process.env.FOREMAN_ROOT || process.cwd()));
}

/** The one finding of a ledger that cannot be opened (§6.20). */
function lockedLine(message: string): Line {
  return {
    ok: false,
    status: "problem",
    findings: [{ code: LOCKED, severity: "problem", message: `the ledger cannot be opened: ${message}`, fix: "Close what holds it, or wait." }],
  };
}

/** Prints a line and says the code it ends with. */
function say(io: CliIo, line: Line): number {
  io.out(printed(line));
  return line.ok ? 0 : 1;
}

/** The trace of what nobody wrote a message for: stderr alone has diagnostics (§6.18). */
function traced(error: unknown, io: CliIo): void {
  if (!(error instanceof ForemanError) && error instanceof Error) io.err(error.stack ?? `${error.name}: ${error.message}`);
}

/** What went wrong in a command: the error line, and the code 1. */
function failed(command: string, error: unknown, io: CliIo): number {
  traced(error, io);
  // Doctor alone turns a ledger it cannot open into its finding (§6.20): the command went right, and this is what it found.
  const locked = command === "doctor" && codeOf(error) === LOCKED;
  return say(io, locked ? lockedLine(messageOf(error)) : errorLine(command, messageOf(error)));
}

/** What a handler gave, as `runCli` takes it: a line alone is a line with nothing to wait for. */
function outcomeOf(gave: Line | Outcome): Outcome {
  return "after" in gave ? (gave as Outcome) : { line: gave as Line };
}

/** Whether the command accepts a report: the one road on which code looks at what a job wrote (§6.2.8). */
function acceptsReport(def: CommandDef, args: Arguments): boolean {
  return def.name === "tick done" && args.values["--ok"] !== undefined;
}

/** What the company's modules add, and the transports registered there (§7.11, §7.13): awaited, as each of the five is. Undefined when nothing is wired. */
function extensionsOf(root: string, deps: CliDeps | null): Promise<Extensions> | undefined {
  return deps?.extensions === undefined ? undefined : deps.extensions(root);
}

/** The command without its line: the root is resolved, one context is opened for every command but `init`, and it is closed before this returns. Throws what went wrong. */
async function run(def: CommandDef, tail: readonly string[], deps: CliDeps | null): Promise<Outcome> {
  const args = read(tail, def);
  const root = rootOf(args);
  // `init` opens no context: there is no company yet, and it makes none but the files.
  if (def.name === "init") return { line: init(root) };
  // Nor do `help` and `version`: they speak of the command line alone, and are asked for wherever a person is, company or none.
  if (def.name === "help" || def.name === "version") {
    noMore(args, 0);
    return outcomeOf(def.name === "help" ? help() : version());
  }
  // The command line never makes a company of the defaults, as a library does: it says where to start.
  if (!existsSync(join(root, COMPANY_FILE))) {
    throw new Refusal(404, `there is no company here: ${root} has no ${COMPANY_FILE}. Run "${NAME} init" first`);
  }
  const ctx = openCtx(root);
  try {
    const handler = HANDLERS[def.name];
    if (handler === undefined) throw new Error(`the command "${def.name}" has no handler in src/cli/run.ts`);
    // Read for the command that accepts a report alone: a worker must be able to report a failure, and a command that accepts nothing must not fail over a module that cannot be loaded.
    const added = acceptsReport(def, args) ? await extensionsOf(root, deps) : undefined;
    return outcomeOf(await handler(scopeOf(ctx, root, deps, added), args));
  } finally {
    // Closed on every road out, before the line is out: Windows lets a file go only when it is closed.
    closeCtx(ctx);
  }
}

/** Runs one command line. `deps` is null when nothing is wired. Exit code 0 or 1. */
export async function runCli(argv: readonly string[], deps: CliDeps | null, io: CliIo = processIo()): Promise<number> {
  // A line that says nothing asks for the list.
  const words = argv.length === 0 ? ["help"] : argv;
  const found = lookup(words);
  if (found === undefined) return say(io, unknownCommand(words));
  const { def, args: tail } = found;

  let outcome: Outcome;
  try {
    outcome = await run(def, tail, deps);
  } catch (error) {
    return failed(def.name, error, io);
  }
  io.out(printed(outcome.line));
  // `serve` stays as long as its server does (§7.11). Its line is out already, so what goes wrong now is said on stderr alone.
  try {
    await outcome.after;
  } catch (error) {
    traced(error, io);
    return 1;
  }
  return outcome.line.ok ? 0 : 1;
}
