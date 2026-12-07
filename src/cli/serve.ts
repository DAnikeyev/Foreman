// `serve`, `start` and `stop`: the three commands that need every area, and so the composition
// root (§7.11, §7.13). The command line gives them the root and prints what they say; until the
// root is wired, each says so in the error line.
//
// `serve` is the one command that stays. Its line is out when the server listens and the command
// returns when the server has stopped, so a process that only serves ends by itself.
import { ForemanError } from "../core/index.ts";
import { noMore, whole } from "./args.ts";
import { errorLine } from "./output.ts";
import type { Line } from "./output.ts";
import type { Handler, Outcome, Scope } from "./run.ts";
import type { CliDeps, LaunchResult } from "./types.ts";

const NOT_WIRED = "not wired yet: the composition root is not built";
/** The most a port can be (§6.5.3); 0 lets the server take any free port. */
const MOST_PORT = 65535;

function notWired(): ForemanError {
  return new ForemanError("cli.not-wired", NOT_WIRED);
}

/** The launcher of the wiring, or the error that says nothing is wired. */
function launcherOf(scope: Scope): NonNullable<CliDeps["launcher"]> {
  const launcher = scope.deps?.launcher;
  if (launcher === undefined) throw notWired();
  return launcher;
}

/** The line of a launcher command is what the launcher said, `ok` first. A failure is the error line: its message, and what the launcher adds beside it, as a start that failed adds its log (§6.21). */
function launched(command: string, result: LaunchResult): Line {
  if (result.ok) return { ...result };
  const { ok: _ok, error, ...rest } = result;
  return errorLine(command, typeof error === "string" && error !== "" ? error : `the ${command} command failed`, rest);
}

export const serveCommands: Readonly<Record<string, Handler>> = {
  serve: async (scope, args): Promise<Outcome> => {
    noMore(args, 0);
    const port = whole(args, "--port", 0, MOST_PORT);
    const serve = scope.deps?.serve;
    if (serve === undefined) throw notWired();
    const handle = await serve(scope.root, port === undefined ? {} : { port });
    // The line is printed first and the promise awaited after (run.ts): who started the server reads where it listens before it ends.
    return { line: { ok: true, address: handle.address, port: handle.port, pid: handle.pid }, after: handle.done };
  },

  start: async (scope, args) => {
    noMore(args, 0);
    const result = await launcherOf(scope).start(scope.root, { quiet: args.switches["--quiet"] === true });
    return launched("start", result);
  },

  stop: async (scope, args) => {
    noMore(args, 0);
    return launched("stop", await launcherOf(scope).stop(scope.root));
  },
};
