// The rows of §6.16 that change a run, a timer or the settings, and the row that stops the server.
// Each row calls the one function that the command of its row calls: the page and the command line
// change the ledger through one door, and the event log says the same of both.
import { changeSettings } from "../core/index.ts";
import { cancelRun, continueRun, rejectRun, retryRun, runView, startRun } from "../pipeline/index.ts";
import type { TimerSpec } from "../timers/index.ts";
import { mayText, only, shown } from "./handlers.ts";
import type { KernelRequest, Row } from "./handlers.ts";
import { HttpError } from "./security.ts";

/** The place a message about a body names. */
const at = (path: string): string => `POST ${path}`;

/** The body of a row that takes `{}`: nothing but an empty object. */
function nothing(request: KernelRequest, path: string): void {
  only(request.body, [], at(path));
}

/** The fields of a timer's spec as the route's body carries them (§6.16): beside `enabled`, not under `spec`. */
const SPEC: readonly string[] = ["kind", "everyMinutes", "time", "weekday", "at"];

export const CONTROL: Row[] = [
  {
    method: "POST",
    path: "/api/timers/{id}",
    body: "{ enabled?: boolean }, or a spec: { kind, everyMinutes?, time?, weekday?, at? }, or both",
    response: "{ timer }",
    token: true,
    handle: ({ deps, body, params }) => {
      const where = at("/api/timers/{id}");
      only(body, ["enabled", ...SPEC], where);
      const enabled = body.enabled;
      if (enabled !== undefined && typeof enabled !== "boolean") throw new HttpError(400, `${where}: enabled must be true or false (got ${shown(enabled)})`);
      // A `kind` replaces the spec, then `enabled` is applied (§6.4.6). The spec is read by the timers, and their message says what to give.
      const spec = SPEC.some((key) => key in body) ? (Object.fromEntries(SPEC.filter((key) => key in body).map((key) => [key, body[key]])) as unknown as TimerSpec) : undefined;
      return { timer: deps.timers.set(params.id, { enabled, spec }) };
    },
  },
  {
    method: "POST",
    path: "/api/timers/{id}/fire",
    body: "{}",
    response: "{ firing }: a TimerFiring",
    token: true,
    handle: (request) => {
      nothing(request, "/api/timers/{id}/fire");
      return { firing: request.deps.timers.runNow(request.params.id) };
    },
  },
  {
    method: "POST",
    path: "/api/settings/{section}",
    body: "The fields of the section, as an object",
    response: "{ settings }",
    token: true,
    handle: ({ ctx, deps, body, params }) => ({ settings: changeSettings(ctx, deps.settingsSections, params.section, body) }),
  },
  {
    method: "POST",
    path: "/api/runs",
    body: "{ pipeline?: string }",
    response: "{ run }",
    token: true,
    handle: ({ ctx, body }) => {
      const where = at("/api/runs");
      only(body, ["pipeline"], where);
      return { run: runView(ctx, startRun(ctx, { pipeline: mayText(body, "pipeline", where), origin: "operator" })) };
    },
  },
  {
    method: "POST",
    path: "/api/runs/{id}/cancel",
    body: "{}",
    response: "{ run }",
    token: true,
    handle: (request) => {
      nothing(request, "/api/runs/{id}/cancel");
      return { run: runView(request.ctx, cancelRun(request.ctx, request.deps.queue, request.params.id)) };
    },
  },
  {
    method: "POST",
    path: "/api/runs/{id}/continue",
    body: "{}",
    response: "{ run }",
    token: true,
    handle: (request) => {
      nothing(request, "/api/runs/{id}/continue");
      return { run: runView(request.ctx, continueRun(request.ctx, request.deps.queue, request.params.id)) };
    },
  },
  {
    method: "POST",
    path: "/api/runs/{id}/reject",
    body: "{ note?: string }",
    response: "{ run }",
    token: true,
    handle: ({ ctx, deps, body, params }) => {
      const where = at("/api/runs/{id}/reject");
      only(body, ["note"], where);
      return { run: runView(ctx, rejectRun(ctx, deps.queue, params.id, mayText(body, "note", where))) };
    },
  },
  {
    method: "POST",
    path: "/api/runs/{id}/retry",
    body: "{}",
    response: "{ run }",
    token: true,
    handle: (request) => {
      nothing(request, "/api/runs/{id}/retry");
      return { run: runView(request.ctx, retryRun(request.ctx, request.params.id)) };
    },
  },
  {
    method: "POST",
    path: "/api/stop",
    body: "{}",
    response: "{}, then the server stops",
    token: true,
    special: "stop",
  },
];
