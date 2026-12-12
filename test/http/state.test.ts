// The state document (§6.19): what `GET /api/state` and `buildState` give the page. Built on every
// ask and kept nowhere: the kernel's keys first, each from the ledger or from what the composition
// root gave; then a key for every slice; then the main cards, in their order, with their HTML.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextId, queryOne, readSettings, VERSION } from "../../src/core/index.ts";
import type { EventRow } from "../../src/core/index.ts";
import { buildState, KERNEL_STATE_KEYS } from "../../src/http/index.ts";
import type { Card, CardContext, DrawerContext, Html, MainCard, StateDocument, StateSlice } from "../../src/http/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job, JobView } from "../../src/jobs/index.ts";
import { answer, failure, HEALTH, rig } from "./helpers/rig.ts";
import { queuedRun, reportPath, task, todo, writeReport } from "./helpers/rows.ts";

/** What one card was given when it rendered. */
interface Given {
  keys: string[];
  slices: string[];
  sections: string[];
  cards: unknown;
  frozen: boolean;
}

/** A main card that keeps what it was given, and says in its HTML what it read of the document and of the slices. */
function mainCard(id: string, order: number, given: Given[]): MainCard {
  return {
    slot: "main",
    id,
    title: `Card ${id}`,
    order,
    render: (context: CardContext): Html => {
      given.push({ keys: Object.keys(context.state), slices: Object.keys(context.slices), sections: context.settingsSections.map((section) => section.id), cards: context.state.cards, frozen: Object.isFrozen(context.state) && Object.isFrozen(context.slices) });
      const notes = context.slices["notes"] as { events: number };
      return `<section id="${id}"><h2>${context.state.jobs.length} jobs, ${notes.events} events</h2></section>` as Html;
    },
  };
}

/** The app of a document made alone, as the rig's server says of itself: the clock does not move in a test. */
const APP = (root: string, startedAt: string): StateDocument["app"] => ({ pid: process.pid, startedAt, uptimeSeconds: 0, root, version: VERSION });

test("18. the state document: every kernel key first, then a slice's key with what it read, then the cards in the order of order with their HTML, each given the sections of the options", async (t) => {
  const given: Given[] = [];
  const drawn: { item: string; keys: string[]; slices: string[]; sections: string[] }[] = [];
  const keysSeenBy: Record<string, string[]> = {};
  // A slice reads the kernel's keys and, through `ctx`, the ledger.
  const notes: StateSlice = {
    id: "notes",
    read: ({ ctx, state }) => {
      keysSeenBy["notes"] = Object.keys(state);
      return { events: (state.events as EventRow[]).length, timers: Number(queryOne(ctx.ledger, "SELECT COUNT(*) AS n FROM timers")?.n ?? 0), now: state.now };
    },
  };
  // A slice is given the kernel's keys alone: no other slice, and no card.
  const later: StateSlice = {
    id: "later",
    read: ({ state }) => {
      keysSeenBy["later"] = Object.keys(state);
      return { seesAnother: "notes" in state, cards: state.cards };
    },
  };
  const jobDrawer: Card = {
    slot: "drawer",
    kind: "job",
    load: (ctx, id) => createQueue(ctx).get(id),
    title: (item) => `Job ${(item as Job).title}`,
    render: (context: DrawerContext): Html => {
      drawn.push({ item: (context.item as Job).id, keys: Object.keys(context.state), slices: Object.keys(context.slices), sections: context.settingsSections.map((section) => section.id) });
      return `<p>${(context.item as Job).title}</p>` as Html;
    },
  };
  const cards = [mainCard("zeta", 20, given), mainCard("beta", 10, given), mainCard("alpha", 10, given)];
  const r = await rig(t, { http: { cards: [...cards, jobDrawer], slices: [notes, later] } });
  const job = task(r, "A task");
  const state = answer<StateDocument>(await r.get("/api/state"));

  // Every kernel key, first and in the order of the constant; then a key for every slice; and `ok` last, as every answer says it.
  assert.deepEqual(Object.keys(state), [...KERNEL_STATE_KEYS, "notes", "later", "ok"]);
  assert.deepEqual(keysSeenBy, { notes: [...KERNEL_STATE_KEYS], later: [...KERNEL_STATE_KEYS] });
  // The slice's key is there with what it read.
  assert.deepEqual(state.notes, { events: state.events.length, timers: 0, now: r.at() });
  assert.deepEqual(state.later, { seesAnother: false, cards: [] });

  // The kernel's keys, each from the ledger or from what the composition root gave.
  assert.equal(state.now, r.at());
  assert.deepEqual(state.app, APP(r.ctx.root, r.at()));
  assert.equal(state.company.name, r.ctx.company.name);
  assert.deepEqual(state.settings, readSettings(r.ctx.ledger, r.sections));
  assert.deepEqual(state.health, HEALTH);
  assert.deepEqual(state.jobs.map((one) => one.id), [job.id]);
  assert.equal("prompt" in state.jobs[0], false);
  assert.deepEqual(state.runs, []);
  assert.deepEqual(state.roles.map((role) => role.id), ["writer"]);
  assert.deepEqual(state.timers, []);
  assert.deepEqual(state.transport, { id: "bridge", running: [], lastExit: null, lastError: null });
  // Every transport the server is said to run, as the view gives them (§6.12): here the one in force alone.
  assert.deepEqual(state.transports, [{ id: "bridge", running: [], lastExit: null, lastError: null }]);
  assert.deepEqual(state.workers, []);

  // The cards: in ascending order of `order`, then by id, with their title and their HTML.
  assert.deepEqual(
    state.cards.map((card) => [card.id, card.title, card.order]),
    [
      ["alpha", "Card alpha", 10],
      ["beta", "Card beta", 10],
      ["zeta", "Card zeta", 20],
    ],
  );
  // What a card says comes from the document and from the slices: one task was queued, and one event says so.
  const said = (id: string, jobs: number, events: number): string => `<section id="${id}"><h2>${jobs} jobs, ${events} events</h2></section>`;
  assert.equal(state.events.length, 1);
  assert.deepEqual(state.cards.map((card) => card.html), [said("alpha", 1, 1), said("beta", 1, 1), said("zeta", 1, 1)]);
  // What every card was given: the document before the cards, the slices, and the sections of the options.
  assert.deepEqual(given, ["alpha", "beta", "zeta"].map(() => ({ keys: [...KERNEL_STATE_KEYS, "notes", "later"], slices: ["notes", "later"], sections: ["transport", "queue", "worker"], cards: [], frozen: true })));

  // Built on every ask, and kept nowhere: what changed is in the next document, and the one asked before is as it was.
  const second = task(r, "A second task");
  const again = answer<StateDocument>(await r.get("/api/state"));
  assert.deepEqual(again.jobs.map((one) => one.id), [job.id, second.id]);
  assert.deepEqual(again.notes, { events: again.events.length, timers: 0, now: r.at() });
  assert.equal(again.events.length, 2);
  assert.equal(again.cards[0].html, said("alpha", 2, 2));
  assert.equal(state.cards[0].html, said("alpha", 1, 1));
  assert.equal(given.length, 6);

  // A drawer is given its item, the slices and the sections; and no main card is rendered for it.
  const drawer = answer(await r.get(`/api/drawer/job/${second.id}`));
  assert.deepEqual(drawer, { ok: true, kind: "job", id: second.id, title: "Job A second task", html: "<p>A second task</p>" });
  assert.deepEqual(drawn, [{ item: second.id, keys: [...KERNEL_STATE_KEYS, "notes", "later"], slices: ["notes", "later"], sections: ["transport", "queue", "worker"] }]);
  assert.equal(given.length, 6, "no main card was rendered for the drawer");

  // And built alone: `buildState` gives the same document, reading the workers from their table; `ok` is the answer's, not the document's.
  const built = buildState(r.ctx, {
    queue: r.queue,
    timers: r.timers,
    settings: readSettings(r.ctx.ledger, r.sections),
    health: HEALTH,
    transport: { id: "bridge", running: [], lastExit: null, lastError: null },
    transports: [{ id: "bridge", running: [], lastExit: null, lastError: null }],
    app: APP(r.ctx.root, r.at()),
    settingsSections: r.sections,
    slices: [notes, later],
    cards: [mainCard("zeta", 20, []), mainCard("beta", 10, []), mainCard("alpha", 10, [])],
  });
  const { ok: _ok, ...document } = again;
  assert.deepEqual(Object.keys(built), [...KERNEL_STATE_KEYS, "notes", "later"]);
  assert.deepEqual(built, document);
});

test("20. the board's order of §6.19, through GET /api/jobs and in the state document; a filter narrows it", async (t) => {
  const r = await rig(t);
  const run = queuedRun(r);
  const writes = [{ path: "company/reports/writer/<job>.md", shape: "A report" }];
  /** A job queued by hand, as a pipeline or a timer would: no prompt of a role is built for it. */
  const queuedBy = (kind: "tick" | "task", origin: "pipeline" | "timer" | "operator", title: string, more: { parentId?: string } = {}): Job =>
    r.queue.enqueue({ id: nextId(r.ctx, "job"), kind, role: "writer", title, prompt: `# Job\n\n${title}`, task: [title], writes, origin, runId: kind === "tick" ? run.id : null, stage: kind === "tick" ? "draft" : null, ...more });
  /** A task that ended well at the moment of the clock. */
  const endedWell = async (title: string): Promise<Job> => {
    const job = task(r, title);
    writeReport(r, job);
    r.queue.lease(job.id, "ann");
    return r.queue.complete(job.id, reportPath(job));
  };
  /** A task whose first attempt failed: queued again, for after a backoff. */
  const inBackoff = (title: string): Job => {
    const job = task(r, title);
    r.queue.lease(job.id, "ann");
    return r.queue.fail(job.id, "Not today");
  };
  const titles = (jobs: JobView[]): string[] => jobs.map((job) => job.title);
  const MINUTE = 60_000;

  // Three moments, and at each what the board groups.
  const first = task(r, "Queued first");
  const ofTheTimer = queuedBy("task", "timer", "Queued by a timer, first of all");
  const leasedEarly = task(r, "Made first, leased last");
  const firstTodo = todo(r, "First to-do");
  r.world.clock.advance(MINUTE);
  const tick = queuedBy("tick", "pipeline", "A tick");
  const ofOneMoment = task(r, "A task of the tick's moment");
  const endedEarly = await endedWell("Ended first");
  r.world.clock.advance(MINUTE);
  const last = task(r, "Queued last");
  const backoff = inBackoff("In a backoff");
  const endedLate = await endedWell("Ended last");
  const parked = task(r, "Parked");
  r.queue.park(parked.id);
  const lastTodo = todo(r, "Second to-do");
  const leasedLate = task(r, "Leased last");
  r.queue.lease(leasedLate.id, "ben");
  r.queue.lease(leasedEarly.id, "cid");
  const child = queuedBy("task", "operator", "A delegated task", { parentId: first.id });

  // The ready ones first, each kind in the order the leases serve it, a job a timer queued after the others of its kind, and between a tick and a task of one moment the tick; then the backoff; then the parked; then the leased, oldest first; then the open; then the ended, newest first.
  const board = [first, tick, ofOneMoment, last, child, ofTheTimer, backoff, parked, leasedEarly, leasedLate, firstTodo, lastTodo, endedLate, endedEarly];
  assert.equal(backoff.availableAt !== null && backoff.availableAt > r.at(), true, "the failed attempt waits for a backoff");
  const jobs = answer<{ jobs: JobView[] }>(await r.get("/api/jobs"));
  assert.deepEqual(titles(jobs.jobs), titles(board));
  const state = answer<StateDocument>(await r.get("/api/state"));
  assert.deepEqual(state.jobs.map((job) => job.id), jobs.jobs.map((job) => job.id), "the state document shows the same board");

  // A filter narrows the board and keeps its order.
  const pick = async (query: string, ...of: Job[]): Promise<void> => {
    const page = answer<{ jobs: JobView[] }>(await r.get(`/api/jobs?${query}`));
    assert.deepEqual(titles(page.jobs), titles(of), query);
  };
  await pick("status=queued", first, tick, ofOneMoment, last, child, ofTheTimer, backoff);
  await pick("status=parked", parked);
  await pick("status=leased", leasedEarly, leasedLate);
  await pick("status=open", firstTodo, lastTodo);
  await pick("status=done", endedLate, endedEarly);
  await pick("status=cancelled");
  await pick("kind=todo", firstTodo, lastTodo);
  await pick("kind=tick", tick);
  await pick("kind=task", first, ofOneMoment, last, child, ofTheTimer, backoff, parked, leasedEarly, leasedLate, endedLate, endedEarly);
  await pick(`run=${run.id}`, tick);
  await pick(`parent=${first.id}`, child);
  await pick("role=nobody");
  await pick("limit=3", first, tick, ofOneMoment);
  await pick("status=leased&role=writer", leasedEarly, leasedLate);
  // A limit or a status that is not one is refused, with the ones there are.
  for (const [query, error] of [
    ["limit=1.5", 'limit must be a whole number from 1 to 200 (got "1.5")'],
    ["status=ended", 'status must be one of queued, leased, done, failed, cancelled, parked, open (got "ended")'],
    ["kind=job", 'kind must be one of tick, task, todo (got "job")'],
  ]) {
    const refused = await r.get(`/api/jobs?${query}`);
    assert.equal(refused.status, 400, query);
    assert.deepEqual(failure(refused), { ok: false, error }, query);
  }

  // What changes through the server moves the board: the first job parked stands with the parked, the oldest first.
  assert.equal((await r.post(`/api/jobs/${first.id}/park`, {})).status, 200);
  const after = answer<{ jobs: JobView[] }>(await r.get("/api/jobs"));
  assert.deepEqual(titles(after.jobs), titles([tick, ofOneMoment, last, child, ofTheTimer, backoff, first, parked, leasedEarly, leasedLate, firstTodo, lastTodo, endedLate, endedEarly]));
});
