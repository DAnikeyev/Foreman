// The state document (§6.19): what the page shows, built on every ask and kept nowhere. The kernel's
// keys come first, each from the ledger or from what the composition root gives; then one key for
// every slice a module registered; then the main cards, each rendered with the document made before it.
import { ConfigError, iso, now, recentEvents, VERSION } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { runViews } from "../pipeline/index.ts";
import { roleViews } from "../roles/index.ts";
import { createWorkerSteps } from "../transports/index.ts";
import { shown } from "./handlers.ts";
import type { Card, StateDocument, StateParts } from "./types.ts";

/** The keys of the state document that belong to the kernel (§6.19). */
export const KERNEL_STATE_KEYS: readonly string[] = [
  "now",
  "app",
  "company",
  "settings",
  "health",
  "jobs",
  "runs",
  "roles",
  "timers",
  "transport",
  "transports",
  "workers",
  "events",
  "cards",
];

/** The lists of the document: how many rows each holds at the most (§6.19). */
const JOBS = 200;
const RUNS = 50;
const EVENTS = 200;

const ID = /^[a-z][a-z0-9-]*$/;

/** A slice is registered once, under a name that is its own: a key of the kernel is filled by the kernel, and `ok` by every answer. Throws ConfigError, naming the slice. */
export function checkSlices(slices: readonly { id: string }[]): void {
  const seen = new Set<string>();
  for (const { id } of slices) {
    if (typeof id !== "string" || !ID.test(id)) throw new ConfigError(`a slice id must match ^[a-z][a-z0-9-]*$ (got ${shown(id)})`);
    if (KERNEL_STATE_KEYS.includes(id)) {
      throw new ConfigError(`the slice "${id}" takes a key of the kernel: the keys now, app, company, settings, health, jobs, runs, roles, timers, transport, transports, workers, events and cards are the kernel's`);
    }
    // Every answer says whether it is ok (§6.16): a slice under that name would make an answer say something else.
    if (id === "ok") throw new ConfigError(`the slice "ok" takes the name of the answer's own field: every answer says whether it is ok, so a slice has another name`);
    if (seen.has(id)) throw new ConfigError(`the slice "${id}" is registered twice`);
    seen.add(id);
  }
}

/** A card is registered once: a main card by its id, a drawer card by what it draws. Throws ConfigError, naming the card. */
export function checkCards(cards: readonly Card[]): void {
  const ids = new Set<string>();
  const kinds = new Set<string>();
  for (const card of cards) {
    if (card.slot === "drawer") {
      if (typeof card.kind !== "string" || card.kind === "") throw new ConfigError("a drawer card says what it draws, in a kind that is not empty");
      if (kinds.has(card.kind)) throw new ConfigError(`the drawer of the kind "${card.kind}" is registered twice`);
      kinds.add(card.kind);
      continue;
    }
    if (typeof card.id !== "string" || !ID.test(card.id)) throw new ConfigError(`a card id must match ^[a-z][a-z0-9-]*$ (got ${shown(card.id)})`);
    if (ids.has(card.id)) throw new ConfigError(`the card "${card.id}" is registered twice`);
    ids.add(card.id);
  }
}

/** What the server says of itself (§6.19): its pid, when it started, for how many seconds it has run, the root and the version. */
export function saysOfItself(ctx: Ctx, self: { pid: number; startedAt: number }): StateDocument["app"] {
  return {
    pid: self.pid,
    startedAt: iso(self.startedAt),
    uptimeSeconds: Math.max(0, Math.floor((ctx.clock() - self.startedAt) / 1000)),
    root: ctx.root,
    version: VERSION,
  };
}

/** What makes the document without its cards. */
export type StatePartsBeforeCards = Omit<StateParts, "cards">;

/** The kernel's keys, then one key a slice, each slice given the kernel's keys alone. No card is rendered here: a card that draws a drawer is given this (§6.15), and no main card is asked for it. Throws ConfigError for a slice that is refused. */
export function kernelAndSlices(ctx: Ctx, parts: StatePartsBeforeCards): { state: StateDocument; slices: Readonly<Record<string, unknown>> } {
  checkSlices(parts.slices);
  const kernel: Record<string, unknown> = {
    now: now(ctx),
    app: parts.app,
    // Whether a worker can be woken from the page (§6.12): the company gives the command or it does not.
    company: { name: ctx.company.name, wake: ctx.company.commands.wake !== undefined },
    settings: parts.settings,
    health: parts.health,
    jobs: parts.queue.list({ limit: JOBS }),
    runs: runViews(ctx, RUNS),
    roles: roleViews(ctx, parts.queue, parts.timers),
    timers: parts.timers.list(),
    transport: parts.transport,
    // Every transport the server runs, the one in force first (§6.12): what the card of health lists with the roles each serves.
    transports: parts.transports,
    // The table of the workers is the transports': it is read through their own reading of it.
    workers: createWorkerSteps(ctx, parts.queue).list(),
    events: recentEvents(ctx.ledger, EVENTS),
    cards: [],
  };
  const slices: Record<string, unknown> = {};
  const state: Record<string, unknown> = { ...kernel };
  for (const slice of parts.slices) {
    const value = slice.read({ ctx, state: Object.freeze({ ...kernel }) });
    slices[slice.id] = value;
    state[slice.id] = value;
  }
  return { state: state as StateDocument, slices };
}

/** The document and, beside it, what its slices read: a card that draws a drawer is given the slices alone (§6.15). Throws ConfigError for a slice or a card that is refused. */
export function stateAndSlices(ctx: Ctx, parts: StateParts): { state: StateDocument; slices: Readonly<Record<string, unknown>> } {
  checkCards(parts.cards);
  const { state: before, slices } = kernelAndSlices(ctx, parts);
  // The document the cards are given: every key but the cards, which are made after it (§6.15).
  const context = { ctx, state: Object.freeze({ ...before, cards: [] }) as StateDocument, slices: Object.freeze({ ...slices }), settingsSections: parts.settingsSections };
  const cards = [...parts.cards]
    // Cards render in ascending order, then by id (§6.15).
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((card) => ({ id: card.id, title: card.title, order: card.order, html: String(card.render(context)) }));
  return { state: { ...context.state, cards } as StateDocument, slices: context.slices };
}

/** The kernel's keys from the parts, then a key a slice, then the main cards in their order, each rendered with the `settingsSections` of the parts in its context (§6.15). */
export function buildState(ctx: Ctx, parts: StateParts): StateDocument {
  return stateAndSlices(ctx, parts).state;
}
