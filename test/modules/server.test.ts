// The page on the real server (§7.12): an ephemeral port, a temporary company, the real
// code of every area. The state holds the kernel's cards and the drawers answer; every POST a card
// asks for is refused without the token and the ledger is as it was; a restart shows the same page;
// and a company module, loaded at the wiring through the registry, is on the page with all it registered.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { configError } from "../core/helpers/check.ts";
import { json } from "../core/helpers/request.ts";
import { query, queryOne } from "../../src/core/index.ts";
import type { SettingsSection } from "../../src/core/index.ts";
import { KERNEL_STATE_KEYS, ROUTES } from "../../src/http/index.ts";
import type { StateDocument } from "../../src/http/index.ts";
import { moduleApi, raw } from "../../src/modules/index.ts";
import type { Module } from "../../src/modules/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { makeDesk, ROUGH, ROUGH_ESCAPED } from "./helpers/desk.ts";
import { read, text } from "./helpers/markup.ts";
import { asks } from "./helpers/page.ts";
import { rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** The ten kernel modules in the order of the page, with the order of their cards (§7.12). */
const CARDS: readonly [id: string, order: number][] = [
  ["health", 10],
  ["digest", 15],
  ["board", 20],
  ["runs", 30],
  ["queue", 40],
  ["roles", 50],
  ["timers", 60],
  ["usage", 70],
  ["events", 80],
  ["settings", 90],
];

type Card = StateDocument["cards"][number];
type Drawer = { ok: boolean; kind: string; id: string; title: string; html: string };
type Page = StateDocument & Record<string, unknown>;

/** A company where everything happened. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made };
}

/** The state the server answers, as the page gets it. */
async function page(r: Rig): Promise<Page> {
  const answer = await r.get("/api/state");
  assert.equal(answer.status, 200);
  return json(answer) as Page;
}

/** A drawer asked of the server. */
async function drawer(r: Rig, kind: string, id: string): Promise<Drawer> {
  const answer = await r.get(`/api/drawer/${kind}/${id}`);
  assert.equal(answer.status, 200, `the drawer ${kind} of ${id}`);
  return json(answer) as Drawer;
}

test("23. with the real server on an ephemeral port and a temporary company: GET /api/state has the ten cards of the kernel modules, and the drawer of a job, a run, a role, a timer and an event answers with the title and the html of the card", async (t) => {
  const { r, made } = await full(t);
  // The server listens on a port the system gave: in the company file it is 0, and nobody is asked for one.
  assert.equal(r.world.ctx.company.server.port, 0);
  assert.ok(Number.isInteger(r.handle.port) && r.handle.port > 0);
  assert.equal(r.handle.url, `http://127.0.0.1:${r.handle.port}`);

  // The state: the kernel's keys, the two slices, and the ten cards in the order of the page, each with its title and its HTML.
  const state = await page(r);
  for (const key of KERNEL_STATE_KEYS) assert.ok(key in state, key);
  assert.deepEqual(
    state.cards.map((card) => [card.id, card.order]),
    CARDS,
  );
  assert.equal(typeof (state.usage as { attempts: number }).attempts, "number");
  assert.equal(typeof (state.digest as { hours: number }).hours, "number");
  for (const card of state.cards) {
    assert.ok(card.title.trim() !== "", card.id);
    assert.equal(typeof card.html, "string", card.id);
    assert.ok((card.html as string).trim() !== "", card.id);
  }
  // What the page receives is what the card renders on the same document.
  const rendered = r.render();
  for (const card of state.cards) assert.equal(card.html, rendered[card.id], card.id);

  // The drawers: each answers with its kind, its id, the title and the HTML of its card.
  const newest = state.events[0];
  assert.ok(newest !== undefined);
  const asked: [kind: string, id: string][] = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.waiting.id],
    ["role", "writer"],
    ["timer", "role:writer"],
    ["event", String(newest.id)],
  ];
  for (const [kind, id] of asked) {
    const answer = await drawer(r, kind, id);
    assert.deepEqual([answer.ok, answer.kind, answer.id], [true, kind, id]);
    assert.equal(typeof answer.title, "string");
    assert.equal(typeof answer.html, "string");
    assert.ok(answer.html.trim() !== "");
    const own = r.drawer(kind, id);
    assert.deepEqual([answer.title, answer.html], [own?.title, own?.html], `the drawer ${kind}`);
  }
  // An id nobody knows, and a kind nobody draws: 404, and what is missing is named.
  for (const [path, error] of [
    ["/api/drawer/job/j-nope", "no job j-nope"],
    ["/api/drawer/event/not-a-number", "no event not-a-number"],
    ["/api/drawer/nonesuch/x", 'no drawer of the kind "nonesuch"'],
  ] as const) {
    const answer = await r.get(path);
    assert.deepEqual([answer.status, json(answer)], [404, { ok: false, error }], path);
  }
});

/** Whether a path as a card asks it is a path as a row of §6.16 names it: a `{name}` takes any word. */
function names(asked: string, row: string): boolean {
  const mine = asked.split("/").slice(1);
  const theirs = row.split("/").slice(1);
  return theirs.length === mine.length && theirs.every((part, at) => (part.startsWith("{") ? mine[at] !== undefined && mine[at] !== "" : part === mine[at]));
}

test("every POST a kernel card asks for is refused without the token, and the ledger is as it was; with the token it is answered", async (t) => {
  const { r, made } = await full(t);
  const rendered = r.render();
  const newest = String(r.document().state.events[0]?.id ?? "1");
  const drawers = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.waiting.id],
    ["role", "writer"],
    ["timer", "routine"],
    ["event", newest],
  ].map(([kind, id]) => r.drawer(kind as string, id as string)?.html ?? "");
  const markups = [...Object.values(rendered), ...drawers];
  const asked = new Set(markups.flatMap((markup) => asks(markup).post));
  // Every row of §6.16 that changes something is asked for by a card, except the one a worker's session uses to take its next job, and the wake, which a card asks for only on a company that gives the command (§6.12) — this one gives none.
  const covered = new Set([...asked].flatMap((path) => ROUTES.filter((row) => row.method === "POST" && names(path, row.path)).map((row) => row.path)));
  const changing = ROUTES.filter((row) => row.method === "POST" && row.token).map((row) => row.path);
  assert.deepEqual(changing.filter((path) => !covered.has(path)), ["/api/jobs/next", "/api/jobs/{id}/wake"]);
  // Each act of each job, each timer and each section has a path of its own: what is collected here is every ask of the page.
  assert.ok(asked.size >= 40, `the cards ask for many a POST, each with its own id (${asked.size})`);

  // What each ask would send: the body a button names, or the fields of its form.
  const bodies = new Map<string, unknown>();
  for (const markup of markups) {
    for (const one of read(markup).buttons) {
      if (one.attrs["data-post"] !== undefined) bodies.set(one.attrs["data-post"], JSON.parse(one.attrs["data-body"] ?? "{}"));
    }
    for (const one of read(markup).forms) bodies.set(one.attrs["data-post"] as string, one.sent);
  }
  const before = r.document().state;
  for (const path of asked) {
    const answer = await r.post(path, bodies.get(path) ?? {}, null);
    assert.deepEqual([answer.status, json(answer)], [403, { ok: false, error: `a POST needs the token in the ${r.world.ctx.company.tokenHeader} header` }], path);
  }
  // Nothing was changed: the page is whole, and the server was not stopped.
  assert.deepEqual(r.document().state, before);
  assert.equal(r.stops(), 0);
  // With the token the same asks reach their routes: none is refused for its token again.
  for (const path of asked) assert.notEqual((await r.post(path, bodies.get(path) ?? {})).status, 403, path);
  // The stop was among them, asked once with the token.
  assert.equal(r.stops(), 1);
});

test("a restart shows the same page: the cards are views of the ledger, and what the page changed is kept", async (t) => {
  const { r, made } = await full(t);
  // The page changed something first: a job parked, a setting written.
  assert.equal((await r.post(`/api/jobs/${made.jobs.ready.id}/park`, {})).status, 200);
  assert.equal((await r.post("/api/settings/queue", { attempts: 7 })).status, 200);
  const before = r.render();
  const drawers = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.waiting.id],
    ["role", "writer"],
    ["timer", "routine"],
    ["event", "1"],
  ].map(([kind, id]) => r.drawer(kind as string, id as string));
  const token = r.handle.token;

  await r.restart();

  // A new server: another token, and the same page from the same ledger.
  assert.ok(r.handle.port > 0);
  assert.notEqual(r.handle.token, token);
  assert.deepEqual(r.render(), before);
  const after = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.waiting.id],
    ["role", "writer"],
    ["timer", "routine"],
    ["event", "1"],
  ].map(([kind, id]) => r.drawer(kind as string, id as string));
  assert.deepEqual(after, drawers);
  assert.equal(r.queue.get(made.jobs.ready.id)?.status, "parked");
  assert.equal(r.settings().queue.attempts, 7);
  assert.deepEqual(
    (await page(r)).cards.map((card) => card.id),
    CARDS.map((one) => one[0]),
  );
  // The page goes on changing through the new server.
  assert.equal((await r.post(`/api/jobs/${made.jobs.ready.id}/retry`, {})).status, 200);
  assert.equal(r.queue.get(made.jobs.ready.id)?.status, "queued");
});

/** How many rows every table of the ledger holds: what a module that writes only an event leaves as it was. */
function counts(r: Rig): Record<string, number> {
  const tables = query(r.ctx.ledger, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return Object.fromEntries(tables.map((row) => [String(row.name), Number(queryOne(r.ctx.ledger, `SELECT COUNT(*) AS n FROM "${String(row.name)}"`)?.n)]));
}

test("a company module, loaded through the registry at the wiring, is on the page with all it registered; its POST needs the token", async (t) => {
  const r = await rig(t, { modules: [makeDesk(moduleApi())] });
  let state = await page(r);
  // Its card comes after the kernel's, rendered on the state, with its slice in the document.
  assert.deepEqual(
    state.cards.map((card) => [card.id, card.order]),
    [...CARDS, ["desk", 95]],
  );
  assert.deepEqual(state.desk, { notes: 0 });
  const desk = state.cards.at(-1) as Card;
  assert.ok((desk.html as string).includes(`${r.world.ctx.company.name}: 2 things and 0 notes.`));
  // A text the module writes is escaped by the tag it was given (§6.15).
  assert.ok((desk.html as string).includes(ROUGH_ESCAPED));
  assert.equal((desk.html as string).includes("<script"), false);

  // Its health check found something while there was no note.
  assert.ok(r.health().findings.some((finding) => finding.code === "desk.no-notes" && finding.severity === "info"));
  // Its settings section and its timer are on the cards of the kernel: a card knows no section and no timer by name.
  assert.ok(r.sections.some((section: SettingsSection) => section.id === "desk"));
  assert.ok(read(r.render().settings as string).forms.some((one) => one.attrs["data-post"] === "/api/settings/desk"));
  // Its heading with the way to its drawer, then whether it is on and its spec in words.
  assert.ok(text(r.render().timers as string).includes("Desk daily desk:daily Open off daily at 10:30"));
  // Its drawer answers as the kernel's do.
  const thing = await drawer(r, "thing", "t-1");
  assert.deepEqual([thing.ok, thing.kind, thing.id, thing.title], [true, "thing", "t-1", `Thing A thing ${ROUGH}`]);
  assert.ok(thing.html.includes(ROUGH_ESCAPED));

  // Its GET route reads; its POST changes something, and needs the token as any POST does (§6.15, §6.17).
  assert.deepEqual(json(await r.get("/api/desk")), { desk: { things: ["t-1", "t-2"], notes: [] }, ok: true });
  const refused = await r.post("/api/desk/note", { text: "a first note" }, null);
  assert.deepEqual([refused.status, json(refused)], [403, { ok: false, error: `a POST needs the token in the ${r.world.ctx.company.tokenHeader} header` }]);
  assert.deepEqual((await page(r)).desk, { notes: 0 });
  const before = counts(r);
  const written = await r.post("/api/desk/note", { text: "a first note" });
  assert.equal(written.status, 200);
  const noted = json(written) as { ok: boolean; noted: string; id: number };
  assert.deepEqual([noted.ok, noted.noted, Number.isInteger(noted.id)], [true, "a first note", true]);
  // The module writes no row by hand (D66): the only table that grew is the log.
  const after = counts(r);
  assert.deepEqual(
    Object.keys(after).filter((table) => after[table] !== before[table]),
    ["events"],
  );
  assert.equal(after.events, before.events + 1);
  // The page grew with it: the slice, the card, the log, and the finding is gone.
  state = await page(r);
  assert.deepEqual(state.desk, { notes: 1 });
  assert.ok((state.cards.at(-1) as Card).html.includes("2 things and 1 notes."));
  assert.ok(state.events.some((event) => event.id === noted.id && event.kind === "desk.note" && event.message === "a first note"));
  assert.ok(text(r.render().events as string).includes("desk.note a first note"));
  assert.equal(r.health().findings.some((finding) => finding.code === "desk.no-notes"), false);
  // And its own route reads what it wrote, from the log, with the read it was given.
  assert.deepEqual(json(await r.get("/api/desk")), { desk: { things: ["t-1", "t-2"], notes: [{ id: noted.id, text: "a first note" }] }, ok: true });
});

test("a company module that is refused at the wiring stops the start, and the module and the list it was refused at are named", async (t) => {
  const card: Module = { id: "company", title: "Company", cards: [{ slot: "main", id: "board", title: "Another board", order: 999, render: () => raw("<p>x</p>") }] };
  const cases: [Module, RegExp][] = [
    [card, /^the module "company": the card "board" is registered twice$/],
    [{ ...card, cards: [{ slot: "drawer", kind: "job", load: () => 1, title: () => "x", render: () => raw("<p>x</p>") }] }, /^the module "company": the drawer of the kind "job" is registered twice$/],
    [{ ...card, cards: [], slices: [{ id: "usage", read: () => 1 }] }, /^the slice "usage" is registered twice$/],
    [{ ...card, cards: [], healthChecks: [{ code: "job.failed", severity: "info", run: () => [] }] }, /^the module "company": healthChecks\[0\]: the health check "job.failed" is a code of the kernel/],
    [{ ...card, cards: [], settings: [{ id: "queue", title: "Again", fields: [] }] }, /^the module "company": the settings section "queue" is one of the kernel's sections/],
    [{ ...card, cards: [], timers: [{ id: "routine", title: "Not its own", spec: { kind: "daily", time: "09:00" }, fire: () => ({ note: "x" }) }] }, /^the module "company": the timer "routine" is not registered: a module's timer is named "\{module id\}:\{name\}", as "company:name"$/],
    [{ ...card, cards: [], routes: [{ method: "POST", path: "/api/todos", handle: () => undefined }] }, /^the module "company": routes\[0\]: the route POST \/api\/todos is taken by the kernel's \/api\/todos/],
    [{ ...card, id: "kernel" }, /^the module "kernel" is not registered: "kernel" is the name the kernel keeps for its own$/],
  ];
  for (const [module, message] of cases) {
    // The registry is asked before the server is made, as a composition root does (§7.13): the refusal stops the start there. The rig closes the company it made, so nothing is left holding a file of the temporary folder.
    const error = await rig(t, { modules: [module] }).then(
      () => undefined,
      (refused: unknown) => refused,
    );
    configError(() => {
      throw error;
    }, message);
  }
});
