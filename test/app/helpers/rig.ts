// A company of the test's own for the composition root: a folder in the temporary files (its config
// files are in company.ts), apps opened on it, and servers run on them. Nothing here reaches the
// machine: no model, no network beyond the loopback, and the clock is the test's, unless a test puts
// a real process beside the company and gives the clock of the machine (§7.13).
//
// Every app opened through the rig is closed before the folder goes, the last opened first, and a
// server that runs on one is stopped by that close: Windows removes no file that is still open.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { json, request } from "../../core/helpers/request.ts";
import type { Answer } from "../../core/helpers/request.ts";
import { makeWorld } from "../../core/helpers/world.ts";
import type { World, WorldOptions } from "../../core/helpers/world.ts";
import { openApp, startServe } from "../../../src/app/index.ts";
import type { App, AppOptions, ServeHandle, ServeOptions } from "../../../src/app/index.ts";
import { CHARTERS, COMPANY, DESK_MODULE, DESK_PATH, PIPELINES, PORT, ROLES, WAIT_MODULE, WAIT_PATH } from "./company.ts";

export { json };
export type { Answer };

/** The JSON of an answer, of the shape a test names: every answer of the page is JSON, of the shape its row says (§6.16). */
export function body<T>(answer: Answer): T {
  return JSON.parse(answer.text) as T;
}

/** The entry of the command line, as a process is started on it. */
export const ENTRY: string = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));

/** The intervals of a server of a test: a look and a ping come in well under a second, and a test waits for neither. */
const QUICK: ServeOptions = { lookMs: 20, pingMs: 80 };

interface RigOptions {
  world?: WorldOptions;
}

export interface Served {
  readonly app: App;
  readonly handle: ServeHandle;
  get(path: string): Promise<Answer>;
  /** A POST with the token of the server; a token of null sends none. */
  post(path: string, body?: unknown, token?: string | null): Promise<Answer>;
}

export interface Rig {
  readonly world: World;
  /** The entry of the command line, absolute: what a launcher command starts. */
  readonly entry: string;
  /** The absolute path of a file under the root. */
  file(path: string): string;
  /** Writes a file under the root, with its folders. */
  write(path: string, text: string): void;
  /** A file under the root, as text. */
  read(path: string): string;
  /** Puts the module of the tests into the company (desk-module.ts). */
  desk(): void;
  /** Puts the module whose step waits into the company (wait-module.ts). */
  waiting(): void;
  /** Opens an app of the company on the clock of the world. It is closed before the folder goes; a server on it is stopped first. */
  open(options?: AppOptions): Promise<App>;
  /** Runs the server of an app (one opened here unless it is given) on any free port unless the options say. */
  serve(options?: ServeOptions & { app?: App }): Promise<Served>;
  /** Whether nothing answers the port. */
  silent(port: number): Promise<boolean>;
  get(port: number, path: string): Promise<Answer>;
  /** A POST with the token in the header the company names. */
  post(port: number, path: string, body?: unknown, token?: string | null): Promise<Answer>;
  /** Processes of the machine the test started on this company. Each is stopped before the folder goes, the last started first. */
  readonly processes: { stop(): Promise<void> }[];
  /** Stops every process, closes every app, then removes the folder. A second call does nothing. */
  close(): Promise<void>;
}

export function rig(t: TestContext, options: RigOptions = {}): Rig {
  const given = options.world;
  const world = makeWorld({
    ...given,
    company: { name: COMPANY, server: { port: PORT }, ...given?.company },
    // A test that gives no roles has the two, and one that gives no pipelines has the two.
    roles: given && "roles" in given ? given.roles : ROLES,
    pipelines: given && "pipelines" in given ? given.pipelines : PIPELINES,
    files: { ...CHARTERS, ...given?.files },
  });
  const opened: App[] = [];
  const processes: Rig["processes"] = [];
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      // Processes of the machine first, then the apps, the last opened first; and every one even when one fails: what came after a
      // fault is its consequence, as a folder a server still holds. A process that outlived its test holds files of the folder, and the suite.
      const faults: unknown[] = [];
      for (const one of [...processes].reverse()) {
        try {
          await one.stop();
        } catch (error) {
          faults.push(error);
        }
      }
      for (const app of opened.reverse()) {
        try {
          await app.close();
        } catch (error) {
          faults.push(error);
        }
      }
      try {
        await world.close();
      } catch (error) {
        faults.push(error);
      }
      if (faults.length > 0) throw faults[0];
    })());
  t.after(close);

  const file = (path: string): string => join(world.root, ...path.split("/"));
  const open = async (more: AppOptions = {}): Promise<App> => {
    const app = await openApp(world.root, { clock: world.clock.now, ...more });
    opened.push(app);
    return app;
  };
  const posted = (port: number, path: string, body: unknown, token: string | null | undefined): Promise<Answer> =>
    request(port, "POST", path, { body, headers: token === null || token === undefined ? {} : { [world.ctx.company.tokenHeader]: token } });

  return {
    world,
    entry: ENTRY,
    processes,
    file,
    write: (path, text) => {
      mkdirSync(dirname(file(path)), { recursive: true });
      writeFileSync(file(path), text, "utf8");
    },
    read: (path) => readFileSync(file(path), "utf8"),
    desk: () => void world.write(DESK_PATH, readFileSync(DESK_MODULE, "utf8")),
    waiting: () => void world.write(WAIT_PATH, readFileSync(WAIT_MODULE, "utf8")),
    open,
    serve: async (options = {}) => {
      const app = options.app ?? (await open());
      const { app: _app, port, ...serve } = options;
      // Any free port unless the test says which: the company file says 0 (§2.4).
      const handle = await startServe(app, { ...QUICK, ...serve, port: port ?? undefined });
      return { app, handle, get: (path) => request(handle.port, "GET", path), post: (path, body, token = handle.token) => posted(handle.port, path, body, token) };
    },
    silent: async (port) => {
      try {
        await request(port, "GET", "/api/health");
        return false;
      } catch {
        return true;
      }
    },
    get: (port, path) => request(port, "GET", path),
    post: posted,
    close,
  };
}

/** The files of the state folder of the company, by their names: what a server leaves there (§6.21), and nothing beside it. */
export function stateFiles(r: Rig): string[] {
  const folder = r.file("company/state");
  return existsSync(folder) ? readdirSync(folder).sort() : [];
}
