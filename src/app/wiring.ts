// What the command line needs of every area (§7.11, §7.13): the one file that changes for it. Each of
// its functions takes the root of the company as `runCli` resolved it, and acts on that company alone.
//
// `serve` is what stays: it opens an app, runs the server on it, and closes the app once the server
// has stopped, whoever stopped it. Nothing is left to hold the process, so it ends by itself with the
// code 0, and nothing calls `process.exit` (D72). A server that is refused takes its app with it.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CliDeps, Extensions } from "../cli/index.ts";
import { closeCtx, openCtx } from "../core/index.ts";
import { openApp, partsOf } from "./app.ts";
import { launcherProbe, launcherStart, launcherStop } from "./launcher.ts";
import { startServe, whenStopped } from "./serve.ts";
import type { App, LaunchOptions, ServeHandle } from "./types.ts";

/** The command line's own file (§7.13): `main.ts` in the `cli` folder beside this module's own in a checkout, and `main.js` there once built: the one of the two that is there. */
const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "cli");
const ENTRY: string = [join(CLI, "main.ts"), join(CLI, "main.js")].find((file) => existsSync(file)) ?? join(CLI, "main.js");

/** What the company's modules add, and the transports registered there, read from an app that is open (§7.13, D89). */
function extensionsOf(app: App): Extensions {
  const sections = partsOf(app).companySections();
  const checks = [...app.modules.healthChecks];
  const validated = app.validators.roles();
  // In the order of their registration: the handlers of each module, module by module.
  const handlers = app.modules.list().flatMap((module) => [...(module.reportHandlers ?? [])]);
  const ids = app.transports.ids();
  return {
    settingsSections: () => [...sections],
    healthChecks: () => [...checks],
    transportIds: () => [...ids],
    validatedRoles: () => [...validated],
    // The registry itself, as the modules left it: it knows a role when one of them registered a validator for it (§6.8).
    validators: () => app.validators,
    reportHandlers: () => [...handlers],
  };
}

/** Runs one launcher function on the company at `root`, on a context of its own that is closed when the call has ended (§7.13). */
async function launched<T>(root: string, run: (options: LaunchOptions) => Promise<T>): Promise<T> {
  const ctx = openCtx(root);
  try {
    return await run({ ctx, entry: ENTRY });
  } finally {
    // Closed on every road out: Windows lets a file go only when it is closed.
    closeCtx(ctx);
  }
}

export const deps: CliDeps = {
  async serve(root, options) {
    const app = await openApp(root);
    let handle: ServeHandle;
    try {
      handle = await startServe(app, options);
    } catch (error) {
      // Nothing is left running of a server that was refused (§7.13): the app goes with it, and the start's error is the one that gets out.
      await app.close().catch(() => undefined);
      throw error;
    }
    // Whoever stops the server (the page, a signal), the app is closed once it has stopped.
    const done = whenStopped(handle).then(() => app.close());
    return { address: handle.url, port: handle.port, pid: handle.pid, done };
  },

  launcher: {
    start: (root, options) => launched(root, (made) => launcherStart({ ...made, quiet: options.quiet })),
    stop: (root) => launched(root, launcherStop),
    probe: (root) => launched(root, launcherProbe),
  },

  async extensions(root) {
    const app = await openApp(root);
    try {
      return extensionsOf(app);
    } finally {
      // Nothing runs in that app; nothing of it stays open, and a second call works as the first did.
      await app.close();
    }
  },
};
