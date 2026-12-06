// The runs (§6.3): what the operator starts, reads, ends and starts again. Each command is one
// transaction of the pipeline's and writes its event, as the page does for the same row (§6.16).
//
// `run start` only queues: the engine of a server takes the run up when no run is going on, so a run
// started with no server waits and is lost by nothing (§6.18).
import { Refusal } from "../core/index.ts";
import { cancelRun, continueRun, getRun, rejectRun, retryRun, runView, runViews, startRun } from "../pipeline/index.ts";
import { noMore, whole, word } from "./args.ts";
import type { Arguments } from "./args.ts";
import type { Handler, Scope } from "./run.ts";

/** `{id}` as the only word of the command line. */
function idOf(args: Arguments): string {
  noMore(args, 1);
  return word(args, 0);
}

export const runCommands: Readonly<Record<string, Handler>> = {
  "run start": (scope, args) => {
    noMore(args, 0);
    return { ok: true, run: startRun(scope.ctx, { pipeline: args.values["--pipeline"], origin: "operator" }) };
  },

  "run list": (scope, args) => {
    noMore(args, 0);
    return { ok: true, runs: runViews(scope.ctx, whole(args, "--limit", 1)) };
  },

  "run show": (scope, args) => {
    const id = idOf(args);
    const run = getRun(scope.ctx, id);
    if (run === undefined) throw new Refusal(404, `no run ${id}`);
    return { ok: true, run: runView(scope.ctx, run) };
  },

  "run cancel": (scope, args) => ({ ok: true, run: cancelRun(scope.ctx, scope.queue, idOf(args)) }),

  "run continue": (scope, args) => ({ ok: true, run: continueRun(scope.ctx, scope.queue, idOf(args)) }),

  "run reject": (scope, args) => ({ ok: true, run: rejectRun(scope.ctx, scope.queue, idOf(args), args.values["--note"]) }),

  "run retry": (scope, args) => ({ ok: true, run: retryRun(scope.ctx, idOf(args)) }),
};
