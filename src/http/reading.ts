// The rows of §6.16 that read: the state, health, events, jobs, runs, roles, timers, settings, usage
// and the drawer. No GET changes anything: each row asks the ledger, or the view the composition root
// gave it, and answers what it was told.
import { eventsBefore, getEvent, readSettings, recentEvents, Refusal } from "../core/index.ts";
import type { JobKind, JobStatus } from "../jobs/index.ts";
import { getRun, runView, runViews, stageLog } from "../pipeline/index.ts";
import { roleViews } from "../roles/index.ts";
import { oneOf, wholeOf } from "./handlers.ts";
import type { Row } from "./handlers.ts";

/** A filter of a list as the query gives it: a text, or nothing when the query does not name it. */
const filter = (query: URLSearchParams, key: string): string | undefined => query.get(key) ?? undefined;

/** The statuses and the kinds a job has (§6.2.2). A record of the union: a value the union gains and this lacks is refused by the typecheck, and nowhere else. */
const STATUSES: Record<JobStatus, true> = { queued: true, leased: true, done: true, failed: true, cancelled: true, parked: true, open: true };
const KINDS: Record<JobKind, true> = { tick: true, task: true, todo: true };

/** What a list of §6.19 holds at the most. */
const MOST_JOBS = 200;
const MOST_RUNS = 200;
const MOST_EVENTS = 500;

export const READING: Row[] = [
  {
    method: "GET",
    path: "/api/state",
    body: "",
    response: "{…state document} (§6.19)",
    token: false,
    handle: ({ deps }) => deps.state(),
  },
  {
    method: "GET",
    path: "/api/health",
    body: "",
    response: "{…health} (§6.20), with app: { pid, startedAt, uptimeSeconds, root, version }",
    token: false,
    handle: ({ deps }) => ({ ...deps.views.health(), app: deps.self() }),
  },
  {
    method: "GET",
    path: "/api/stream",
    body: "",
    response: "The live stream (§6.17)",
    token: false,
    special: "stream",
  },
  {
    method: "GET",
    path: "/api/events",
    body: "",
    response: "{ events }: the n (1 to 500, 200) events older than before, newest first; without before, the newest",
    token: false,
    handle: ({ ctx, query }) => {
      const limit = wholeOf(query, "limit", { least: 1, most: MOST_EVENTS }) ?? 200;
      const before = wholeOf(query, "before", { least: 1 });
      return { events: before === undefined ? recentEvents(ctx.ledger, limit) : eventsBefore(ctx.ledger, before, limit) };
    },
  },
  {
    method: "GET",
    path: "/api/events/{id}",
    body: "",
    response: "{ event }",
    token: false,
    handle: ({ ctx, params }) => {
      // An id that is not a number is no id: it is looked for as none, and never bound to the ledger.
      const event = /^\d+$/.test(params.id) ? getEvent(ctx.ledger, Number(params.id)) : undefined;
      if (event === undefined) throw new Refusal(404, `no event ${params.id}`);
      return { event };
    },
  },
  {
    method: "GET",
    path: "/api/jobs",
    body: "",
    response: "{ jobs }: JobViews (§6.19), the open ones first in the order of the board (§6.19), then the ended, newest first; at most 200",
    token: false,
    handle: ({ deps, query }) => ({
      jobs: deps.queue.list({
        status: oneOf(query, "status", STATUSES),
        kind: oneOf(query, "kind", KINDS),
        role: filter(query, "role"),
        runId: filter(query, "run"),
        parentId: filter(query, "parent"),
        limit: wholeOf(query, "limit", { least: 1, most: MOST_JOBS }),
      }),
    }),
  },
  {
    method: "GET",
    path: "/api/jobs/{id}",
    body: "",
    response: "{ job }: the job whole, with its prompt and its result",
    token: false,
    handle: ({ deps, params }) => {
      const job = deps.queue.get(params.id);
      if (job === undefined) throw new Refusal(404, `no job ${params.id}`);
      return { job };
    },
  },
  {
    method: "GET",
    path: "/api/runs",
    body: "",
    response: "{ runs }: RunViews, newest first; at most 200",
    token: false,
    handle: ({ ctx, query }) => ({ runs: runViews(ctx, wholeOf(query, "limit", { least: 1, most: MOST_RUNS })) }),
  },
  {
    method: "GET",
    path: "/api/runs/{id}",
    body: "",
    response: "{ run }: a RunView with its stages",
    token: false,
    handle: ({ ctx, params }) => {
      const run = getRun(ctx, params.id);
      if (run === undefined) throw new Refusal(404, `no run ${params.id}`);
      return { run: runView(ctx, run) };
    },
  },
  {
    method: "GET",
    path: "/api/runs/{id}/stages/{stage}/log",
    body: "",
    response: "{ log }: every line of the stage's tail",
    token: false,
    handle: ({ ctx, params }) => ({ log: stageLog(ctx, params.id, params.stage) }),
  },
  {
    method: "GET",
    path: "/api/roles",
    body: "",
    response: "{ roles }: RoleViews (§6.19)",
    token: false,
    handle: ({ ctx, deps }) => ({ roles: roleViews(ctx, deps.queue, deps.timers) }),
  },
  {
    method: "GET",
    path: "/api/roles/{id}",
    body: "",
    response: "{ role }: the RoleView",
    token: false,
    handle: ({ ctx, deps, params }) => {
      const roles = roleViews(ctx, deps.queue, deps.timers);
      const role = roles.find((one) => one.id === params.id);
      if (role === undefined) throw new Refusal(404, `no role "${params.id}": the roles are ${roles.map((one) => one.id).join(", ") || "none"}`);
      return { role };
    },
  },
  {
    method: "GET",
    path: "/api/timers",
    body: "",
    response: "{ timers }: the TimerRows",
    token: false,
    handle: ({ deps }) => ({ timers: deps.timers.list() }),
  },
  {
    method: "GET",
    path: "/api/timers/{id}",
    body: "",
    response: "{ timer }",
    token: false,
    handle: ({ deps, params }) => {
      const timer = deps.timers.get(params.id);
      if (timer === undefined) {
        const ids = deps.timers.list().map((one) => one.id);
        throw new Refusal(404, `no timer ${params.id}: the timers are ${ids.join(", ") || "none"}`);
      }
      return { timer };
    },
  },
  {
    method: "GET",
    path: "/api/settings",
    body: "",
    response: "{ settings, sections }: the settings in force, and the sections with their fields",
    token: false,
    handle: ({ ctx, deps }) => ({ settings: readSettings(ctx.ledger, deps.settingsSections), sections: deps.settingsSections }),
  },
  {
    method: "GET",
    path: "/api/usage",
    body: "",
    response: "{ usage }: a UsageSummary (§7.9) of the last n days (default 7), of one job alone when job is given",
    token: false,
    handle: ({ deps, query }) => ({
      usage: deps.views.usage({ days: wholeOf(query, "days") ?? 7, jobId: filter(query, "job"), role: filter(query, "role"), worker: filter(query, "worker") }),
    }),
  },
  {
    method: "GET",
    path: "/api/drawer/{kind}/{id}",
    body: "",
    response: '{ kind, id, title, html }; or 404, no {kind} {id}, when the card\'s load gives undefined; or 404, no drawer of the kind "{kind}", when no card has a drawer card of that kind',
    token: false,
    handle: ({ ctx, deps, params }) => {
      const card = deps.drawers.get(params.kind);
      if (card === undefined) throw new Refusal(404, `no drawer of the kind "${params.kind}"`);
      const item = card.load(ctx, params.id);
      if (item === undefined) throw new Refusal(404, `no ${params.kind} ${params.id}`);
      // The slices, and no main card: a drawer is its own card's HTML (§6.15).
      const { state, slices } = deps.before();
      return { kind: params.kind, id: params.id, title: card.title(item), html: String(card.render({ ctx, state, slices, settingsSections: deps.settingsSections, item })) };
    },
  },
];
