// Every command of §6.18 as data: the worker's first, then the operator's, in the order of the tables.
// The usage is written as the tables write it, without the quotes a shell needs: the test of the docs
// compares the two, entry by entry. It is also what the command line is read against (args.ts), so
// `help`, the reader and the message of a missing argument are one text and cannot disagree.
import { NAME, VERSION } from "../core/index.ts";
import { errorLine } from "./output.ts";
import type { Line } from "./output.ts";
import type { CommandDef } from "./types.ts";

interface Entry {
  /** The words before the first `{…}` of the table's first column. */
  name: string;
  /** The positional words of the first column, as it writes them. */
  positional?: string[];
  /** The flags of the arguments cell, in its order, as it writes them without the quotes. */
  flags?: string[];
  about: string;
}

function entry(given: Entry): CommandDef {
  return { name: given.name, usage: [given.name, ...(given.positional ?? []), ...(given.flags ?? [])].join(" "), about: given.about };
}

/** Every command of §6.18 in the order of its tables. */
const ENTRIES: CommandDef[] = [
  entry({
    name: "tick next",
    flags: ["--as {name}", "--role {id}", "--kind {tick or task}", "--count {n}"],
    about: "Takes one ready job for the worker --as names, with its whole prompt; says none when nothing is ready. With --count, up to that many jobs in one transaction, and never more than queue.batchMax.",
  }),
  entry({
    // The two rows of the table are one command: a report is one of the two.
    name: "tick done",
    positional: ["{id}"],
    flags: ["--ok {file}", "--fail {reason}", "--usage {json}"],
    about: "Reports the job: --ok with a file the job names, which is checked before the job is accepted, or --fail with the reason, which gives the job a new attempt. With --ok, --usage may give what the harness counted, as JSON or as the path of a file that holds it.",
  }),
  entry({
    name: "worker",
    flags: ["--as {name}", "--role {id}", "--max-jobs {n}", "--max-minutes {n}"],
    about: "One step of the worker procedure: a job for the worker --as names, or a reason to stop.",
  }),
  entry({
    name: "worker stop",
    flags: ["--as {name}"],
    about: "Tells the worker --as names, or every worker, to stop at its next step.",
  }),
  entry({
    name: "automation print",
    flags: ["--as {name}"],
    about: "Prints the worker procedure a worker session is started with.",
  }),
  entry({ name: "help", about: "Lists every command with its usage." }),
  entry({ name: "version", about: "Says the name and the version of the package." }),
  entry({ name: "init", about: "Writes a company that works into the folder, and keeps every file that is there." }),
  entry({ name: "status", about: "Says whether the server runs, what waits in the jobs and the runs, and what health says of it." }),
  entry({ name: "doctor", about: "Reads the ledger, the config files and the port, and says what is wrong and what to do; exits 1 with a problem." }),
  entry({ name: "serve", flags: ["--port {n}"], about: "Runs the server of the company in this process, until it is stopped." }),
  entry({ name: "start", flags: ["--quiet"], about: "Starts the server in a process of its own and opens the page, unless --quiet is given." }),
  entry({ name: "stop", about: "Stops the server of the company." }),
  entry({
    name: "job list",
    flags: ["--status {s}", "--kind {k}", "--role {r}", "--limit {n}"],
    about: "Lists the jobs in the order of the board, narrowed by status, kind and role.",
  }),
  entry({ name: "job show", positional: ["{id}"], about: "Gives a job whole, its prompt included." }),
  entry({ name: "job cancel", positional: ["{id}"], about: "Cancels a job; one that a worker holds ends when the worker reports or its lease runs out." }),
  entry({ name: "job park", positional: ["{id}"], about: "Parks a task until it is retried." }),
  entry({ name: "job retry", positional: ["{id}"], about: "Makes a job ready again, with a fresh count of attempts." }),
  entry({ name: "job done", positional: ["{id}"], flags: ["--note {text}"], about: "Marks a to-do done, with a note." }),
  entry({
    name: "task add",
    positional: ["{role}", "{text}"],
    flags: ["--title {t}", "--parent {id}", "--as {name}"],
    about: "Queues a task for a role; with --parent and --as, a worker delegates it from the task it holds.",
  }),
  entry({ name: "todo add", positional: ["{title}"], flags: ["--note {text}"], about: "Opens a to-do for the operator." }),
  entry({ name: "role list", about: "Lists the roles with what they manage, their schedule and the tasks that wait for them." }),
  entry({ name: "role show", positional: ["{id}"], about: "Gives one role." }),
  entry({ name: "timer list", about: "Lists the timers with their schedule and whether they are on." }),
  entry({ name: "timer show", positional: ["{id}"], about: "Gives one timer." }),
  entry({ name: "timer set", positional: ["{id}", "{spec}"], about: "Replaces the schedule of a timer with the spec given as JSON." }),
  entry({ name: "timer on", positional: ["{id}"], about: "Turns a timer on; its next moment counts from now." }),
  entry({ name: "timer off", positional: ["{id}"], about: "Turns a timer off." }),
  entry({ name: "timer fire", positional: ["{id}"], about: "Runs the action of a timer now; the schedule does not move." }),
  entry({ name: "run start", flags: ["--pipeline {id}"], about: "Queues a run of a pipeline; a server takes it up when no run is going on." }),
  entry({ name: "run list", flags: ["--limit {n}"], about: "Lists the newest runs, each with its stages." }),
  entry({ name: "run show", positional: ["{id}"], about: "Gives a run with its stages." }),
  entry({ name: "run cancel", positional: ["{id}"], about: "Cancels a run with the ticks of it that are open." }),
  entry({ name: "run continue", positional: ["{id}"], about: "Continues a run that waits for the operator." }),
  entry({ name: "run reject", positional: ["{id}"], flags: ["--note {text}"], about: "Rejects a run at the stage it waits at, with a note." }),
  entry({ name: "run retry", positional: ["{id}"], about: "Queues a failed run again, from its first stage that is not done." }),
  entry({ name: "settings", about: "Gives the settings in force and the sections with their fields." }),
  entry({ name: "settings set", positional: ["{section}", "{json}"], about: "Changes fields of one section, given as JSON; the other fields stay." }),
  entry({
    name: "usage",
    flags: ["--days {n}", "--role {r}", "--worker {w}", "--job {id}"],
    about: "Sums the attempts of the last days by role, by worker and by day; of one job alone with --job.",
  }),
  entry({
    name: "digest",
    flags: ["--hours {n}"],
    about: "One line for a person or for a director: the jobs that wait, by role; what waits for the operator; what failed in the hours named, each with its last error; the runs by status; the timers that are due; and the usage of those hours.",
  }),
  entry({ name: "events", flags: ["--before {id}", "--limit {n}"], about: "Lists the newest events, or those older than --before." }),
];

/** Every command of §6.18, as data: what `help` prints and the docs test reads. */
export const COMMANDS: CommandDef[] = ENTRIES;

const BY_NAME: ReadonlyMap<string, CommandDef> = new Map(ENTRIES.map((def) => [def.name, def]));
/** The line of `help`. */
export function help(): Line {
  return { ok: true, commands: ENTRIES.map((one) => ({ name: one.name, usage: one.usage, about: one.about })) };
}

/** The line of `version`. */
export function version(): Line {
  return { ok: true, name: NAME, version: VERSION };
}

/** The command the first words name, and the words that stand after it. The longer name is tried first: `worker stop` before `worker`. */
export function lookup(words: readonly string[]): { def: CommandDef; args: string[] } | undefined {
  const one = words[0];
  if (one === undefined) return undefined;
  const two = words[1] === undefined ? undefined : BY_NAME.get(`${one} ${words[1]}`);
  if (two !== undefined) return { def: two, args: words.slice(2) };
  const found = BY_NAME.get(one);
  return found === undefined ? undefined : { def: found, args: words.slice(1) };
}

/** The error line for words that name no command (§6.18). Two words are named when the first begins commands of two and is none of one word. */
export function unknownCommand(words: readonly string[]): Line {
  const one = words[0] ?? "";
  const two = words[1];
  const beginsTwo = two !== undefined && !BY_NAME.has(one) && [...BY_NAME.keys()].some((name) => name.startsWith(`${one} `));
  const list = ENTRIES.map((def) => def.name).join(", ");
  return errorLine(beginsTwo ? `${one} ${two}` : one, `unknown command "${beginsTwo ? `${one} ${two}` : one}": the commands are ${list}`);
}
