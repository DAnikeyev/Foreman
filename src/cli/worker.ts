// The worker's commands (§6.13, §6.18): what a session runs to take a job and to report it, the loop
// that tells it when to stop, and the procedure it is started with. A worker is a name (`--as`):
// every job is leased to one, so that the board and health can say who holds what.
//
// The queue here is the one every worker leases through (§6.2.4), so the fairness rule holds for a
// session on the command line as it does for the transport of a server.
import { readFileSync, statSync } from "node:fs";
import { inside, Refusal } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Job, JobHandout, ReportedUsage } from "../jobs/index.ts";
import { reportedUsage } from "../jobs/index.ts";
import { automationPrompt } from "../transports/index.ts";
import { choice, noMore, whole, word } from "./args.ts";
import type { Line } from "./output.ts";
import type { Handler, Scope } from "./run.ts";

/** A job as a worker is handed it: whole, with its prompt, without its result. */
function handout(job: Job): JobHandout {
  const { result: _result, ...given } = job;
  return given;
}

/** A text as JSON, or the message of why it is none. */
function parsed(text: string): { value?: unknown; error?: string } {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * What `--usage` of a report gives (§6.11): the JSON itself, or the path of a file under the company folder that
 * holds it, for a long JSON is easier left in a file than quoted on a command line. Only its shape is looked at.
 * Throws Refusal (400), and (403) for a path that leaves the company folder.
 */
function usageOf(ctx: Ctx, given: string, usage: string): ReportedUsage {
  const how = `--usage takes the JSON itself, or the path of a file under the company folder that holds it. ${usage}`;
  let read = parsed(given.trim());
  if (read.error !== undefined) {
    // Not JSON, so the path of a file: one that leaves the company folder is refused by `inside` with its own words, as a report's is.
    const path = inside(ctx.root, given.trim());
    const most = ctx.company.limits.bodyBytes;
    let text: string;
    try {
      // Looked at by its size before it is read, so that a file of any size is not read whole; and by what was read, for a file may grow between the two.
      if (statSync(path).size > most) throw new Refusal(400, `--usage names a file of more than ${most} bytes. ${how}`);
      text = readFileSync(path, "utf8");
      if (Buffer.byteLength(text, "utf8") > most) throw new Refusal(400, `--usage names a file of more than ${most} bytes. ${how}`);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal(400, `--usage names a file that cannot be read: ${error instanceof Error ? error.message : String(error)}. ${how}`);
    }
    // An editor of Windows saves a byte order mark before the text (as it does in a config file, §7.1). It names the encoding and is no JSON.
    read = parsed(text.replace(/^\uFEFF/, ""));
    if (read.error !== undefined) throw new Refusal(400, `--usage names a file that is not JSON: ${read.error}. ${how}`);
  }
  try {
    return reportedUsage(read.value);
  } catch (error) {
    if (error instanceof Refusal) throw new Refusal(400, `${error.message}: ${how}`);
    throw error;
  }
}

export const workerCommands: Readonly<Record<string, Handler>> = {
  "tick next": (scope, args) => {
    noMore(args, 0);
    // A name that says nothing is no name: the worker steps refuse it before anything is leased.
    const as = args.values["--as"] ?? "";
    const kind = choice(args, "--kind", ["tick", "task"]);
    const count = whole(args, "--count", 1);
    // The visit is noted first, as a step of the loop does: a `tick next` that hands out nothing still says that the worker came (§6.20).
    scope.workers.visit(as);
    const options = { worker: as, role: args.values["--role"], kind };
    // With --count, up to that many jobs in one transaction: for a session that hands them to helpers of its own and reports each (§6.2.4).
    if (count !== undefined) {
      const jobs = scope.queue.leaseMany(options, count).map((job) => handout(job));
      return { ok: true, jobs, count: jobs.length };
    }
    const job = scope.queue.leaseNext(options);
    return job === null ? { ok: true, none: true } : { ok: true, job: handout(job) };
  },

  "tick done": async (scope, args) => {
    const id = word(args, 0);
    noMore(args, 1);
    const ok = args.values["--ok"];
    const fail = args.values["--fail"];
    if (ok !== undefined && fail !== undefined) throw new Refusal(400, `--ok and --fail were both given: give one of them. ${args.usage}`);
    // A reason reports no usage: the attempt is the job's failure, and nothing of the harness is read (§6.11).
    const usage = args.values["--usage"];
    if (usage !== undefined && ok === undefined) throw new Refusal(400, `--usage goes with --ok alone. ${args.usage}`);
    // Nothing is accepted before code has looked at it (§6.2.8): a refusal gets out as it is, and names what to fix.
    if (ok !== undefined) return { ok: true, job: await scope.queue.complete(id, ok, usage === undefined ? undefined : usageOf(scope.ctx, usage, args.usage)) };
    if (fail !== undefined) return { ok: true, job: scope.queue.fail(id, fail) };
    throw new Refusal(400, `--ok or --fail is needed: ${args.usage}`);
  },

  worker: (scope, args) => {
    noMore(args, 0);
    // The bounds are held to the range of their setting where the sitting opens: the message of that refusal is the worker loop's.
    const step = scope.workers.step({
      as: args.values["--as"] ?? "",
      role: args.values["--role"],
      maxJobs: whole(args, "--max-jobs"),
      maxMinutes: whole(args, "--max-minutes"),
    });
    return { ...step };
  },

  "worker stop": (scope, args) => {
    noMore(args, 0);
    return { ok: true, stopped: scope.workers.stop(args.values["--as"]) };
  },

  "automation print": (scope, args) => {
    noMore(args, 0);
    return { ok: true, prompt: automationPrompt(scope.ctx, args.values["--as"]) };
  },
};
