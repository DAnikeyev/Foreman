import type { Ctx, EventRow, Settings, SettingsSection } from "../core/index.ts";
import type { Health } from "../health/index.ts";
import type { JobView, Queue } from "../jobs/index.ts";
import type { RunView } from "../pipeline/index.ts";
import type { RoleView } from "../roles/index.ts";
import type { TimerRow, Timers } from "../timers/index.ts";
import type { TransportState, WakeWorker, WorkerView } from "../transports/index.ts";
import type { UsageSummary } from "../usage/index.ts";

/** HTML built with the kernel's `html` tag or `raw` (§7.12): the only text a card may put on the page. */
export type Html = string & { readonly kind: "html" };

export interface StateDocument {
  now: string;
  app: { pid: number; startedAt: string; uptimeSeconds: number; root: string; version: string };
  /** Whether `commands.wake` is given in company.json (§6.12): the page shows **Wake a worker** only then. */
  company: { name: string; wake: boolean };
  settings: Settings;
  health: Health;
  /** At most 200: the open ones first in the order of the board (§6.19); then the ended, newest first. */
  jobs: JobView[];
  /** At most 50, newest first, each with its stages. */
  runs: RunView[];
  roles: RoleView[];
  timers: TimerRow[];
  transport: TransportState;
  /** Every transport the server runs, the one in force first (§6.12); `transport` is the first of them. */
  transports: TransportState[];
  workers: WorkerView[];
  /** At most 200, newest first. */
  events: EventRow[];
  /** The main cards, in the order they render, with their HTML. */
  cards: { id: string; title: string; order: number; html: string }[];
  /** Then one key for every registered slice. */
  [slice: string]: unknown;
}

export interface Route {
  method: "GET" | "POST";
  /** An exact path under /api/ that no kernel route uses. */
  path: string;
  /** Returns the body of an ok answer, or throws Refusal or ConfigError. */
  handle(request: RequestInput): Promise<unknown> | unknown;
}

export interface RequestInput {
  ctx: Ctx;
  /** The JSON object of the body; `{}` for a GET and for an empty body. */
  body: Record<string, unknown>;
  query: URLSearchParams;
}

/** One line of the route table (§6.16): what the docs test reads. */
export interface RouteDef {
  method: "GET" | "POST";
  path: string;
  body: string;
  response: string;
  token: boolean;
}

export interface StateSlice {
  /** ^[a-z][a-z0-9-]*$; unique; never a key of the kernel (§6.19). */
  id: string;
  read(ctx: SliceContext): unknown;
}

export interface SliceContext {
  ctx: Ctx;
  /** The kernel's keys, built before the slices. */
  state: Readonly<Record<string, unknown>>;
}

export interface MainCard {
  slot: "main";
  /** ^[a-z][a-z0-9-]*$; unique. */
  id: string;
  title: string;
  /** Cards render in ascending order, then by id. */
  order: number;
  render(ctx: CardContext): Html;
}

export interface DrawerCard {
  slot: "drawer";
  /** What it draws: "job", "run", "event", "role" or "timer" for the kernel. Unique. */
  kind: string;
  /** The item, or undefined when there is none with that id. */
  load(ctx: Ctx, id: string): unknown | undefined;
  title(item: unknown): string;
  render(ctx: DrawerContext): Html;
}

export type Card = MainCard | DrawerCard;

export interface CardContext {
  ctx: Ctx;
  state: Readonly<StateDocument>;
  slices: Readonly<Record<string, unknown>>;
  /** Every settings section in force, the kernel's and the modules' (§6.23): what a card builds a form of the settings from. */
  settingsSections: readonly SettingsSection[];
}

export interface DrawerContext extends CardContext {
  item: unknown;
}

export interface StateParts {
  queue: Queue;
  timers: Timers;
  /** The settings in force. */
  settings: Settings;
  health: Health;
  transport: TransportState;
  /** Every transport the server runs, the one in force first (§6.12). */
  transports: TransportState[];
  /** What the server says of itself. */
  app: StateDocument["app"];
  /** Every settings section in force, the kernel's and the modules': what every card is given (§6.15). */
  settingsSections: SettingsSection[];
  slices: StateSlice[];
  cards: MainCard[];
}

export interface HttpViews {
  /** The health document, as the server here sees it. */
  health: () => Health;
  transport: () => TransportState;
  /** Every transport the server runs, the one in force first (§6.12). */
  transports: () => TransportState[];
  /** The workers the ledger knows (§6.19). */
  workers: () => WorkerView[];
  usage: (filter: { days: number; jobId?: string; role?: string; worker?: string }) => UsageSummary;
}

export interface HttpActions {
  /** Makes the engine look at once after a change (§4). */
  wake(): void;
  /** What `POST /api/stop` calls after it answered (§6.21). */
  stop(): Promise<void> | void;
}

export interface HttpOptions {
  queue: Queue;
  timers: Timers;
  routes: Route[];
  cards: Card[];
  slices: StateSlice[];
  settingsSections: SettingsSection[];
  views: HttpViews;
  actions: HttpActions;
  /** Runs the wake command of the company for a job (§6.12); null when the company gives none, and then the row of a wake refuses. */
  wakeWorker?: WakeWorker | null;
  /** The company's `server.port` unless given; 0 takes any free port. */
  port?: number;
  /** 24 random bytes in hex unless given. */
  token?: string;
  /** 500 unless given: how often another process's change is looked for. */
  lookMs?: number;
  /** 15000 unless given: the keep-alive of the stream. */
  pingMs?: number;
  /** The folder of the page's files: `../web` beside this module unless given. */
  webDir?: string;
  pid?: number;
  /** When the server started, in ms. */
  startedAt?: number;
}

export interface HttpHandle {
  url: string;
  port: number;
  token: string;
  /** The pages connected to the live stream. */
  pages(): number;
  /** Says that something changed in this process: the stream sends one `change`, at its next look at the latest (§6.17). */
  changed(): void;
  /** Ends the streams, closes the server and every connection. */
  close(): Promise<void>;
}
