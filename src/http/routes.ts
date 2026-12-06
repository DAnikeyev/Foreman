// The route table of §6.16 as data, one row a route, and the reading of a request that finds its row.
// The table is what the document, the tests and the page are read against, and the same rows are what
// answers a request: a route cannot be there without its row, nor a row without what answers it.
import { ConfigError } from "../core/index.ts";
import { CONTROL } from "./controls.ts";
import { shown } from "./handlers.ts";
import type { Row } from "./handlers.ts";
import { QUEUE } from "./jobs.ts";
import { READING } from "./reading.ts";
import { readTarget } from "./security.ts";
import type { Target } from "./security.ts";
import type { Route, RouteDef } from "./types.ts";

/** Every row with what answers it, in the order of the tables of §6.16. */
export const ROWS: readonly Row[] = [...READING, ...QUEUE, ...CONTROL];

/** The kernel's routes (§6.16), as data. */
export const ROUTES: RouteDef[] = ROWS.map(({ method, path, body, response, token }) => ({ method, path, body, response, token }));

/** A row's path in parts: a word, or a `{name}` that takes any part which is not empty. */
interface Shape {
  row: Row;
  parts: string[];
  taken: number;
}

const SHAPES: Shape[] = [...ROWS]
  .map((row) => {
    const parts = row.path.split("/").slice(1);
    return { row, parts, taken: parts.filter((part) => part.startsWith("{")).length };
  })
  // A path written in full is asked before a pattern of the same length takes its part.
  .sort((a, b) => a.taken - b.taken);

/** The kernel row a request names, with what its `{name}` parts took. */
export function findRow(method: string, target: Target): { row: Row; params: Record<string, string> } | undefined {
  for (const { row, parts } of SHAPES) {
    if (row.method !== method || parts.length !== target.segments.length) continue;
    const params: Record<string, string> = {};
    let found = true;
    for (const [at, part] of parts.entries()) {
      const given = target.segments[at];
      if (part.startsWith("{") && part.endsWith("}")) {
        if (given === "") {
          found = false;
          break;
        }
        params[part.slice(1, -1)] = given;
      } else if (part !== given) {
        found = false;
        break;
      }
    }
    if (found) return { row, params };
  }
  return undefined;
}

/** A module's route by what a request asks: the method and the path as it is written. */
export type ModuleRoutes = ReadonlyMap<string, Route>;

/**
 * Whether a path is an exact one under `/api/`, as a request names it. A request is compared by its
 * decoded path, so a path written with a percent, a query, an empty part or a `{name}` is either one
 * no request could name or not exact; such a route would be registered for nothing. And no dot part:
 * a browser never sends one, and a module has no need of the way up.
 */
function exact(path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith("/api/") || /[{}%?#]/.test(path)) return false;
  try {
    const read = readTarget(path);
    return read.path === path && read.segments.every((part) => part !== "" && part !== "." && part !== "..");
  } catch {
    return false;
  }
}

/**
 * What the modules add (§6.15): an exact path under `/api/` that no kernel route uses, each once.
 * Read before anything is started, so that a route that is refused leaves no server behind. Throws
 * ConfigError, naming the route.
 */
export function readModuleRoutes(routes: readonly Route[]): ModuleRoutes {
  const byAsk = new Map<string, Route>();
  routes.forEach((route: unknown, index: number) => {
    const place = `a module's route ${index + 1}`;
    if (typeof route !== "object" || route === null) throw new ConfigError(`${place}: must be an object with a method, a path and a handle (got ${shown(route)})`);
    const { method, path, handle } = route as Record<string, unknown>;
    if (method !== "GET" && method !== "POST") throw new ConfigError(`${place}: method must be "GET" or "POST" (got ${shown(method)})`);
    if (!exact(path)) {
      throw new ConfigError(`${place}: ${shown(path)} is not an exact path under /api/: a module's route is a path that begins with /api/, as a request names it: no query, no percent, no empty part, no dot part and no {name}`);
    }
    if (typeof handle !== "function") throw new ConfigError(`${place}: ${method} ${path} has no handle that is a function`);
    const named = `the route ${method} ${path}`;
    // The kernel's rows are asked first: a path one of them takes, written in full or by a `{name}`, is not a module's.
    const ofKernel = findRow(method, readTarget(path))?.row.path;
    if (ofKernel !== undefined) throw new ConfigError(`${named} is taken by the kernel's ${ofKernel}: a module's route is a path no kernel route uses`);
    if (byAsk.has(`${method} ${path}`)) throw new ConfigError(`${named} is registered twice`);
    byAsk.set(`${method} ${path}`, route as Route);
  });
  return byAsk;
}
