// The kernel's cards (§7.12): ten modules in the order of the page; each card
// renders on an empty company and on a full one; every text a person or a model wrote comes out
// escaped; every link is one of this page; and nothing is there that the page's policy refuses.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { configError } from "../core/helpers/check.ts";
import { nextId } from "../../src/core/index.ts";
import { DIGEST_HOURS, digestOf } from "../../src/cli/index.ts";
import type { Digest } from "../../src/cli/index.ts";
import type { DrawerCard, MainCard } from "../../src/http/index.ts";
import type { ReportedUsage } from "../../src/jobs/index.ts";
import { KERNEL_STATE_KEYS } from "../../src/http/index.ts";
import { createModuleRegistry, KERNEL_MODULES, raw } from "../../src/modules/index.ts";
import type { Module, RegistryTargets } from "../../src/modules/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { elements, read, says, text, withClass } from "./helpers/markup.ts";
import { asks, abroad, buttons, ESCAPED, forbidden, rows, unsaid } from "./helpers/page.ts";
import { HOSTILE, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** The modules of §6.15 in the order of the page: the id, the title of their card, its order, and the kinds of their drawers. */
const TABLE: readonly [id: string, title: string, order: number, drawers: readonly string[]][] = [
  ["health", "Health", 10, []],
  ["digest", "Digest", 15, []],
  ["board", "The board", 20, ["job"]],
  ["runs", "Runs", 30, ["run"]],
  ["queue", "Tick queue", 40, []],
  ["roles", "Roles", 50, ["role"]],
  ["timers", "Timers", 60, ["timer"]],
  ["usage", "Usage", 70, []],
  ["events", "Events", 80, ["event"]],
  ["settings", "Settings", 90, []],
];
const IDS: readonly string[] = TABLE.map((one) => one[0]);

/** The targets of a registry that keeps nothing: the kernel's modules hand nothing to the other registries. */
const QUIET: RegistryTargets = {
  addSettings: () => undefined,
  addTimer: () => undefined,
  addStep: () => undefined,
  addValidator: () => undefined,
  addReportHandler: () => undefined,
  addTransport: () => undefined,
  addHooks: () => undefined,
};

/** A company where everything happened, every card rendered. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled; rendered: Record<string, string> }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made, rendered: r.render() };
}

/** What every card must be: a string that says nothing nobody wrote, links only to this page, and carries nothing the page refuses. */
function wholesome(id: string, markup: string): void {
  assert.equal(typeof markup, "string", `${id} renders a string`);
  assert.ok(markup.trim() !== "", `${id} renders something`);
  assert.deepEqual(unsaid(markup), [], `${id} says no text nobody wrote`);
  assert.deepEqual(abroad(markup), [], `${id} links only to this page`);
  assert.deepEqual(forbidden(markup), [], `${id} has no style, no event attribute, no script and no style tag`);
}

/** The names of the four columns of the board, with how many jobs each holds. */
const columns = (board: string): string[] => withClass(board, "div", "column").map((one) => says(one.inner, "h3")[0] ?? "");

/** The text a card shows, read. */
const said = (markup: string): string => text(markup);

/** A task of the writer whose file was accepted: a job with a result, as a worker's report leaves it. */
async function accepted(r: Rig, file: string): Promise<string> {
  const job = r.queue.enqueue({
    id: nextId(r.ctx, "job"),
    kind: "task",
    role: "writer",
    title: `Writes ${file}`,
    prompt: "Write the file.",
    task: ["Write the file."],
    writes: [{ path: file, shape: "Whatever is asked" }],
    origin: "operator",
  });
  mkdirSync(dirname(join(r.world.root, file)), { recursive: true });
  writeFileSync(join(r.world.root, file), "kept");
  r.queue.lease(job.id, "ann");
  await r.queue.complete(job.id, file);
  return job.id;
}

test("12. every kernel module has an id and a title; their ids are the ten of §6.15; their orders rise as in the table", () => {
  assert.deepEqual(KERNEL_MODULES.map((one) => one.id), IDS);
  assert.ok(Object.isFrozen(KERNEL_MODULES));
  for (const [id, title, order, kinds] of TABLE) {
    const module = KERNEL_MODULES.find((one) => one.id === id) as Module;
    assert.equal(module.title, title);
    const main = module.cards?.filter((card) => card.slot === "main") as MainCard[];
    assert.equal(main.length, 1, `${id} has one main card`);
    assert.equal(main[0].id, id);
    assert.equal(main[0].title, title);
    assert.equal(main[0].order, order);
    const drawers = module.cards?.filter((card) => card.slot === "drawer") as DrawerCard[];
    assert.deepEqual(drawers.map((card) => card.kind), kinds);
    // A kernel module adds no route and no health check: the kernel's are http's and health's own (§7.12).
    assert.equal(module.routes, undefined);
    assert.equal(module.healthChecks, undefined);
    assert.equal(module.settings, undefined);
    assert.equal(module.timers, undefined);
  }
  // Through the registry, as a composition root registers them: the cards in the order of the page, and the one slice.
  const registry = createModuleRegistry(QUIET);
  for (const module of KERNEL_MODULES) registry.register(module);
  const mains = registry.cards.filter((card) => card.slot === "main") as MainCard[];
  assert.deepEqual(
    mains.map((card) => [card.id, card.order]),
    TABLE.map((one) => [one[0], one[2]]),
  );
  assert.deepEqual(registry.slices.map((slice) => slice.id), ["digest", "usage"]);
  assert.equal(registry.routes.length, 0);
  assert.equal(registry.healthChecks.length, 0);
  assert.deepEqual(registry.list(), KERNEL_MODULES);
  // Nobody stands in for a card, a drawer or a slice of the kernel's.
  const card: MainCard = { slot: "main", id: "board", title: "Another board", order: 999, render: () => raw("<p>x</p>") };
  const drawer: DrawerCard = { slot: "drawer", kind: "job", load: () => 1, title: () => "x", render: () => raw("<p>x</p>") };
  configError(() => registry.register({ id: "company", title: "Company", cards: [card] }), /^the module "company": the card "board" is registered twice$/);
  configError(() => registry.register({ id: "company", title: "Company", cards: [{ ...card, id: "own" }, drawer] }), /^the module "company": the drawer of the kind "job" is registered twice$/);
  configError(() => registry.register({ id: "company", title: "Company", slices: [{ id: "usage", read: () => 1 }] }), /^the slice "usage" is registered twice$/);
  // A slice is not a key of the document, which is the kernel's to fill (§6.19).
  assert.equal(KERNEL_STATE_KEYS.includes("usage"), false);
  assert.equal(KERNEL_STATE_KEYS.includes("digest"), false);
});

test("13. every kernel main card renders on an empty company without throwing, and its HTML is a string", async (t) => {
  const r = await rig(t);
  const rendered = r.render();
  assert.deepEqual(Object.keys(rendered), IDS);
  for (const [id, markup] of Object.entries(rendered)) wholesome(id, markup);
  const card = (id: string): ReturnType<typeof read> => read(rendered[id] as string);
  const { state } = r.document();
  assert.equal(state.jobs.length, 0);
  assert.equal(state.runs.length, 0);
  assert.equal(state.workers.length, 0);

  // Health: the status and every finding with its fix, the transport, no worker, the queue, and the stop.
  const health = r.health();
  assert.equal(text(withClass(rendered.health as string, "span", "pill")[0]?.inner ?? ""), health.status);
  assert.equal(elements(rendered.health as string, "li").length, health.findings.length);
  for (const finding of health.findings) assert.ok(card("health").text.includes(`${finding.code} ${finding.message} Fix: ${finding.fix}`), finding.code);
  assert.match(card("health").text, /It started no job yet\./);
  assert.match(card("health").text, /No worker is known yet: one is known when it takes a job\./);
  assert.match(card("health").text, /0 ready, 0 with a worker, 0 parked\./);
  assert.match(card("health").text, /Runs: 0 queued, 0 running, 0 waiting\. Timers: \d+ due, 0 with an error\./);
  const stop = buttons(rendered.health as string)["Stop server"];
  assert.equal(stop["data-post"], "/api/stop");
  assert.match(stop["data-confirm"] ?? "", /Stop the server\?/);
  assert.ok((stop.class ?? "").split(" ").includes("danger"));

  // The board: four empty columns and the two forms, which send nothing until the operator writes.
  assert.deepEqual(withClass(rendered.board as string, "div", "column").map((one) => says(one.inner, "p")[0]), ["Nothing.", "Nothing.", "Nothing.", "Nothing."]);
  assert.deepEqual(columns(rendered.board as string), ["Queued (0)", "Running (0)", "For you (0)", "Done (0)"]);
  const boardForms = card("board").forms;
  assert.deepEqual(boardForms.map((one) => one.attrs["data-post"]), ["/api/tasks", "/api/todos"]);
  assert.deepEqual(boardForms.map((one) => one.sent), [{}, {}]);
  assert.deepEqual(elements(boardForms[0].inner, "option").map((one) => one.attrs.value), ["", "writer", "editor"]);
  assert.deepEqual(says(boardForms[0].inner, "button"), ["Queue the task"]);
  assert.deepEqual(says(boardForms[1].inner, "button"), ["Open the to-do"]);

  // Runs, ticks, roles and timers.
  assert.match(card("runs").text, /No run is going on\./);
  assert.match(card("runs").text, /No run has ended yet\./);
  assert.deepEqual(card("runs").forms.map((one) => one.attrs["data-post"]), ["/api/runs"]);
  assert.deepEqual(elements(card("runs").forms[0].inner, "option").map((one) => one.attrs.value), ["", "brief"]);
  assert.deepEqual(says(rendered.queue as string, "h3"), ["With a worker (0)", "Waiting for one (0)", "The last 20 that ended (0)"]);
  // The roles with the way to each one's drawer; the timers are listed in the order the timers give them (by their id): each is there, by its id.
  assert.deepEqual(
    withClass(rendered.roles as string, "ul", "list").flatMap((one) => elements(one.inner, "li")).map((one) => says(one.inner, "h3")[0]),
    [`Writer ${HOSTILE} writer Open`, "Editor editor Open"],
  );
  assert.deepEqual(
    withClass(rendered.timers as string, "ul", "list")
      .flatMap((one) => elements(one.inner, "li"))
      .map((one) => text(withClass(one.inner, "span", "mono")[0]?.inner ?? ""))
      .sort(),
    ["role:editor", "role:writer", "routine"],
  );

  // Usage, events and settings.
  assert.match(card("usage").text, /The last 7 days: 0 attempt\(s\)/);
  assert.match(card("usage").text, /No role made an attempt that ended\./);
  assert.match(card("usage").text, /No worker made an attempt that ended\./);
  // Nothing was reported either: said apart, in its own lines.
  assert.match(card("usage").text, /No attempt reported a usage./);
  assert.match(card("usage").text, /No role reported a usage./);
  assert.match(card("usage").text, /No worker reported a usage./);
  assert.match(card("usage").text, /No model reported a usage./);
  assert.deepEqual(elements(rendered.events as string, "li").length, state.events.length);
  if (state.events.length === 0) assert.equal(card("events").text, "Nothing is in the log yet.");
  assert.deepEqual(card("settings").forms.map((one) => one.attrs["data-post"]), ["/api/settings/transport", "/api/settings/queue", "/api/settings/worker"]);
  assert.ok(card("settings").text.includes("Changed by hand"));
  assert.ok(rows(rendered.settings as string).some((row) => row[0] === "Name" && row[1] === r.world.ctx.company.name));
});

test("14. every kernel main card renders on a full state without throwing: a job in every state, a run in every state, a timer, a worker, events", async (t) => {
  const { r, made, rendered } = await full(t);
  const { state } = r.document();
  // The state is full indeed.
  for (const status of ["queued", "leased", "done", "failed", "cancelled", "parked", "open"]) assert.ok(state.jobs.some((job) => job.status === status), `a job is ${status}`);
  for (const status of ["queued", "running", "waiting", "done", "failed", "rejected", "cancelled"]) assert.ok(state.runs.some((run) => run.status === status), `a run is ${status}`);
  assert.ok(state.timers.some((timer) => timer.lastError !== null));
  assert.ok(state.workers.length > 0);
  assert.ok(state.events.length > 0);
  assert.deepEqual(Object.keys(rendered), IDS);
  for (const [id, markup] of Object.entries(rendered)) wholesome(id, markup);

  // Each card says what the state holds.
  assert.deepEqual(columns(rendered.board as string), ["Queued (5)", "Running (2)", "For you (1)", "Done (9)"]);
  const health = said(rendered.health as string);
  for (const code of ["job.failed", "timer.error", "run.waiting", "todo.open"]) assert.ok(health.includes(code), code);
  assert.match(health, /2 known; the last visit /);
  assert.match(health, /3 ready, 2 with a worker, 1 parked\./);
  assert.match(health, /Runs: 1 queued, 1 running, 1 waiting\. Timers: 0 due, 1 with an error\./);
  const runs = read(rendered.runs as string);
  assert.match(runs.text, /Start a run r-1 · A brief running/);
  const live = state.runs.find((run) => run.id === made.runs.running.id);
  assert.ok(live !== undefined);
  for (const stage of live.stages) assert.ok(runs.text.includes(`${stage.title} ${stage.name} ${stage.status}`), stage.name);
  // The other runs that go on stand under it, the newest first, each with its own acts: one that waits for the operator says at what stage, since when, and is answered from here.
  const also = runs.markup.split("Also going on, the newest first</h3>")[1]?.split("<h3>The runs that ended</h3>")[0] ?? "";
  const others = elements(also, "li");
  assert.equal(others.length, 2);
  assert.ok(text(others[0]?.inner ?? "").includes("r-7 queued · A brief"), text(others[0]?.inner ?? ""));
  assert.ok(text(others[1]?.inner ?? "").includes("r-2 waiting · A brief · it waits at the stage Approve the brief since 2026-01-15 15:06Z · its to-do"), text(others[1]?.inner ?? ""));
  for (const [item, acts] of [
    [others[0], ["cancel"]],
    [others[1], ["continue", "cancel", "reject"]],
  ] as const) {
    assert.deepEqual(asks(item?.inner ?? "").post.map((path) => path.split("/").at(-1)), acts);
    // Each is its drawer's away.
    assert.ok(buttons(item?.inner ?? "").Open !== undefined);
  }
  assert.deepEqual(rows(rendered.runs as string).slice(1).map((row) => row[0].slice(0, 3)), ["r-6", "r-5", "r-4", "r-3"]);
  assert.deepEqual(says(rendered.queue as string, "h3"), ["With a worker (1)", "Waiting for one (1)", "The last 20 that ended (4)"]);
  assert.match(said(rendered.roles as string), /5 of its tasks wait for a worker\. Its last task: j-9 queued/);
  const sum = r.usage({ days: 7 });
  assert.ok(sum.attempts > 0);
  const usage = said(rendered.usage as string);
  assert.ok(usage.includes(`The last 7 days: ${sum.attempts} attempt(s)`));
  assert.ok(usage.includes(`${sum.promptChars} prompt characters`));
  for (const group of [...sum.byRole, ...sum.byWorker]) {
    assert.ok(rows(rendered.usage as string).some((row) => row[0] === group.key && row[1] === String(group.attempts) && row[2] === String(group.promptChars)), group.key);
  }
  assert.deepEqual(elements(rendered.events as string, "li").length, state.events.length);
  assert.ok(said(rendered.events as string).includes(`desk.made ${HOSTILE} made a thing`));
});

test("15. a title with <script> in it comes out escaped from every kernel card", async (t) => {
  const { r, made, rendered } = await full(t);
  // No card lets a tag through, and every card that shows such a text shows it whole, as text.
  for (const [id, markup] of Object.entries(rendered)) assert.equal(/<(script|style)(?=[\s>/])/i.test(markup), false, id);
  for (const id of ["board", "runs", "queue", "roles", "timers", "events", "health"]) {
    assert.ok((rendered[id] as string).includes(ESCAPED), `${id} shows the text escaped`);
    assert.ok(read(rendered[id] as string).text.includes(HOSTILE), `${id} reads as the text itself`);
  }
  // The same of every drawer: a title, a stage, a name, an error and a message of the log.
  const noted = r.document().state.events.find((one) => one.kind === "desk.made");
  assert.ok(noted !== undefined);
  const drawers: [kind: string, id: string, titleHas: boolean][] = [
    ["job", made.jobs.ready.id, true],
    ["run", made.runs.running.id, false],
    ["role", "writer", true],
    ["timer", "routine", false],
    ["event", String(noted.id), false],
  ];
  for (const [kind, id, inTitle] of drawers) {
    const found = r.drawer(kind, id);
    assert.ok(found !== undefined, `the drawer ${kind} of ${id}`);
    assert.equal(/<(script|style)(?=[\s>/])/i.test(found.html), false, `drawer ${kind}`);
    assert.ok(found.html.includes(ESCAPED), `drawer ${kind} shows the text escaped`);
    assert.ok(text(found.html).includes(HOSTILE), `drawer ${kind} reads as the text itself`);
    // A title is text for the page to set as text (§7.2): it carries the title as it is, markup and all.
    assert.equal(found.title.includes(HOSTILE), inTitle, `the title of the drawer ${kind}`);
  }
});

test("16. every href and every src of every kernel card begins with / or is #", async (t) => {
  const { r, made, rendered } = await full(t);
  // What a card asks the page is an address of this page too: a POST under /api/, a drawer by its own address.
  for (const [id, markup] of Object.entries(rendered)) {
    for (const one of asks(markup).drawer) assert.match(one, /^\/api\/drawer\/[a-z]+\/[^\s"'?#]+$/, `${id}: ${one}`);
    for (const one of asks(markup).post) assert.match(one, /^\/api\/[a-z]/, `${id}: ${one}`);
  }
  // The file a job had accepted is read on the page under /media/ when the page can show it; any other file is only named.
  const hrefs = (id: string): (string | undefined)[] => elements((r.drawer("job", id) as { html: string }).html, "a").map((one) => one.attrs.href);
  assert.deepEqual(hrefs(made.jobs.done.id), ["/media/writer/done.md"]);
  assert.deepEqual(hrefs(made.jobs.ready.id), []);
  // A job whose accepted file the page does not show as text, and one outside the reports: named, and not linked.
  const wrote = await accepted(r, "company/reports/writer/kept.bin");
  assert.deepEqual(hrefs(wrote), []);
  const elsewhere = await accepted(r, "company/notes/plan.md");
  assert.deepEqual(hrefs(elsewhere), []);
  assert.ok(said((r.drawer("job", elsewhere) as { html: string }).html).includes("company/notes/plan.md"));
});

test("17. no kernel card has an inline style=, an on…= attribute or a <script> or <style> tag", async (t) => {
  const { made, rendered, r } = await full(t);
  // The reader finds each of the four, so that an empty answer below is the cards' and not the reader's.
  assert.deepEqual(forbidden('<a style="color:red" onclick="x()" href="/a">t</a><script>1</script><STYLE>a{}</STYLE>'), ["<a style>", "<a onclick>", "<script>", "<style>"]);
  for (const [id, markup] of Object.entries(rendered)) assert.deepEqual(forbidden(markup), [], id);
  const noted = r.document().state.events.find((one) => one.kind === "desk.made");
  assert.ok(noted !== undefined);
  const drawers: [kind: string, id: string][] = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.running.id],
    ["role", "writer"],
    ["timer", "routine"],
    ["event", String(noted.id)],
  ];
  for (const [kind, id] of drawers) assert.deepEqual(forbidden((r.drawer(kind, id) as { html: string }).html), [], `drawer ${kind}`);
});

test("the Usage card draws what was measured and what the workers reported apart — in all, by role, by worker and by model — and a count nobody gave as a dash", async (t) => {
  const r = await rig(t);
  const reported = async (file: string, worker: string, usage?: ReportedUsage): Promise<void> => {
    const job = r.queue.enqueue({
      id: nextId(r.ctx, "job"),
      kind: "task",
      role: "writer",
      title: `Writes ${file}`,
      prompt: "Write the file.",
      task: ["Write the file."],
      writes: [{ path: file, shape: "Whatever is asked" }],
      origin: "operator",
    });
    mkdirSync(dirname(join(r.world.root, file)), { recursive: true });
    writeFileSync(join(r.world.root, file), "kept");
    r.queue.lease(job.id, worker);
    await r.queue.complete(job.id, file, usage);
  };
  await reported("company/a.md", "ann", { model: "m-1", inputTokens: 12000, cachedTokens: 9000, outputTokens: 800, reasoningTokens: null, costUsd: 0.04 });
  await reported("company/b.md", "ann", { model: "m-2", inputTokens: 100, cachedTokens: null, outputTokens: 10, reasoningTokens: 5, costUsd: null });
  await reported("company/c.md", "bob");
  const usage = r.render().usage as string;
  wholesome("usage", usage);

  // Three attempts were made and two reported: the card says each on its own line.
  assert.match(usage, /The last 7 days: 3 attempt\(s\)/);
  assert.match(
    usage,
    /2 attempt\(s\) reported a usage: 12100 input tokens; of which cached 9000; 810 output tokens; reasoning 5; cost \$0\.04\. A number a worker gave, and not one the kernel measured\./,
  );
  const tables = elements(usage, "table").map((one) => rows(one.inner));
  // Measured, by role and by worker; reported, by role, by worker and by model.
  assert.deepEqual(tables.map((one) => one[0]), [
    ["role", "Attempts", "Prompt characters", "Wall time"],
    ["worker", "Attempts", "Prompt characters", "Wall time"],
    ["role", "Attempts reporting", "Input tokens", "Of which cached", "Output tokens", "Cost (USD)"],
    ["worker", "Attempts reporting", "Input tokens", "Of which cached", "Output tokens", "Cost (USD)"],
    ["model", "Attempts reporting", "Input tokens", "Of which cached", "Output tokens", "Cost (USD)"],
  ]);
  // The measured tables count every attempt, reported or not; the reported tables only those that reported.
  assert.deepEqual(tables[1].slice(1).map((row) => [row[0], row[1]]), [["ann", "2"], ["bob", "1"]]);
  assert.deepEqual(tables[2].slice(1), [["writer", "2", "12100", "9000", "810", "0.04"]]);
  assert.deepEqual(tables[3].slice(1), [["ann", "2", "12100", "9000", "810", "0.04"]]);
  // A count nobody gave is a dash, and never a zero.
  assert.deepEqual(tables[4].slice(1), [
    ["m-1", "1", "12000", "9000", "800", "0.04"],
    ["m-2", "1", "100", "—", "10", "—"],
  ]);
});

/** A digest as a slice hands it to a card: one of everything, for the branches of the card. */
const FULL: Digest = {
  at: "2026-12-13T10:00:00.000Z",
  since: "2026-12-12T10:00:00.000Z",
  hours: 24,
  jobs: { queued: { writer: 2, editor: 1 }, leased: { writer: 1 }, parked: { reviewer: 1 } },
  forYou: {
    todos: [{ id: "j-1", title: "Approve <b>the budget</b>", since: "2026-12-13T09:00:00.000Z" }],
    runs: [{ id: "r-1", pipeline: "brief", since: "2026-12-13T09:30:00.000Z" }],
    todosInAll: 1,
    runsInAll: 1,
  },
  failed: {
    jobs: [{ id: "j-5", title: "Write the draft", role: "writer", attempts: 3, at: "2026-12-13T09:45:00.000Z", error: "after 3 attempts: <i>no source</i>" }],
    runs: [{ id: "r-2", pipeline: "brief", status: "rejected", at: "2026-12-13T08:00:00.000Z", error: "rejected by the operator" }],
    jobsInAll: 1,
    runsInAll: 1,
  },
  runs: { queued: 0, running: 1, waiting: 1, done: 4, failed: 1, rejected: 0, cancelled: 2 },
  timers: [{ id: "routine", title: "The routine", dueAt: "2026-12-13T08:00:00.000Z" }],
  timersInAll: 1,
  usage: {
    measured: {
      attempts: 3,
      promptChars: 3000,
      wallMs: 125_000,
      byRole: [
        { role: "writer", attempts: 2, promptChars: 2000, wallMs: 125_000 },
        { role: "editor", attempts: 1, promptChars: 1000, wallMs: 0 },
      ],
    },
    reported: {
      attempts: 1,
      inputTokens: 12000,
      outputTokens: 800,
      cachedTokens: 9000,
      reasoningTokens: null,
      costUsd: 0.04,
      byRole: [{ role: "writer", attempts: 1, inputTokens: 12000, outputTokens: 800, cachedTokens: 9000, reasoningTokens: null, costUsd: 0.04 }],
    },
    byOutcome: { running: 0, done: 2, failed: 1, "lease-expired": 0, cancelled: 0 },
  },
};

/** The Digest card, drawn from a digest the test made: what a card is given by its slice. */
function drawDigest(r: Rig, digest: unknown): string {
  const card = KERNEL_MODULES.find((one) => one.id === "digest")?.cards?.[0] as MainCard;
  return String(card.render({ ctx: r.ctx, state: {} as never, slices: { digest }, settingsSections: [] }));
}

test("the Digest card draws what its slice says: the jobs that wait by role, what waits for the operator, what failed with its error, the runs, the timers that are due, and the usage apart", async (t) => {
  const r = await rig(t);
  const markup = drawDigest(r, FULL);
  wholesome("digest", markup);
  assert.deepEqual(says(markup, "h3"), ["Jobs that wait", "For you", "What failed", "Runs", "Timers that are due", "Usage"]);
  assert.match(markup, /<p>The last 24 hours, at 2026-12-13 10:00Z\.<\/p>/);
  // The jobs that wait: a role a line, those with the most waiting first.
  const tables = elements(markup, "table").map((one) => rows(one.inner));
  assert.deepEqual(tables[0], [
    ["Role", "Queued", "With a worker", "Parked"],
    ["writer", "2", "1", "0"],
    ["editor", "1", "0", "0"],
    ["reviewer", "0", "0", "1"],
  ]);
  // What waits and what failed: the way to each in its drawer, when, and the error; a text a model wrote comes out escaped.
  const controls = buttons(markup);
  assert.deepEqual(
    Object.entries(controls).map(([label, attrs]) => [label, attrs["data-drawer"], attrs["data-post"]]),
    [
      ["j-1", "/api/drawer/job/j-1", undefined],
      ["r-1", "/api/drawer/run/r-1", undefined],
      ["j-5", "/api/drawer/job/j-5", undefined],
      ["r-2", "/api/drawer/run/r-2", undefined],
      ["routine", "/api/drawer/timer/routine", undefined],
    ],
  );
  assert.match(markup, /Approve &lt;b&gt;the budget&lt;\/b&gt; <span class="small muted">since 2026-12-13 09:00Z<\/span>/);
  assert.match(markup, /Write the draft \(writer\), 3 attempt\(s\) <span class="small muted">2026-12-13 09:45Z<\/span><br \/><span class="small bad">after 3 attempts: &lt;i&gt;no source&lt;\/i&gt;<\/span>/);
  assert.match(markup, /brief, rejected <span class="small muted">2026-12-13 08:00Z<\/span><br \/><span class="small bad">rejected by the operator<\/span>/);
  assert.equal(text(markup).includes("more"), false, "a list that holds them all says nothing of more");
  assert.equal(markup.includes("<b>the budget</b>"), false, "a title is a text, and never markup");
  assert.equal(text(markup).includes("Approve <b>the budget</b>"), true, "and it is read as it was written");
  // The runs, every status; the timer that is due.
  assert.match(
    markup,
    /<p><span class="pill queued">queued<\/span> 0 · <span class="pill running">running<\/span> 1 · <span class="pill waiting">waiting<\/span> 1 · <span class="pill done">done<\/span> 4 · <span class="pill failed">failed<\/span> 1 · <span class="pill rejected">rejected<\/span> 0 · <span class="pill cancelled">cancelled<\/span> 2<\/p>/,
  );
  assert.match(markup, /The routine <span class="small muted">was due at 2026-12-13 08:00Z<\/span>/);
  assert.match(markup, /A server that runs fires them at its next look\./);
  // The usage: measured and reported apart, and a count nobody gave as a dash.
  assert.match(
    markup,
    /<strong>Measured\.<\/strong> 3 attempt\(s\): running 0, done 2, failed 1, lease-expired 0, cancelled 0\. 3000 prompt characters read, once for each attempt; 2 min 5 s of work with a worker\./,
  );
  assert.deepEqual(tables[1], [
    ["Role", "Attempts", "Prompt characters", "Wall time"],
    ["writer", "2", "2000", "2 min 5 s"],
    ["editor", "1", "1000", "0 ms"],
  ]);
  assert.match(
    markup,
    /<strong>Reported by the workers\.<\/strong> 1 attempt\(s\) reported a usage: 12000 input tokens; of which cached 9000; 800 output tokens; cost \$0\.04\. A number a worker gave, and not one the kernel measured\./,
  );
  assert.deepEqual(tables[2], [
    ["Role", "Attempts reporting", "Input tokens", "Of which cached", "Output tokens", "Cost (USD)"],
    ["writer", "1", "12000", "9000", "800", "0.04"],
  ]);
  // The card asks for nothing: it opens drawers, and writes nothing.
  assert.deepEqual(asks(markup), { post: [], drawer: ["/api/drawer/job/j-1", "/api/drawer/run/r-1", "/api/drawer/job/j-5", "/api/drawer/run/r-2", "/api/drawer/timer/routine"] });
});

test("the Digest card on a day when nothing happened says so in each part; and it says when its slice is not one", async (t) => {
  const r = await rig(t);
  const empty = drawDigest(r, { ...FULL, jobs: { queued: {}, leased: {}, parked: {} }, forYou: { todos: [], runs: [], todosInAll: 0, runsInAll: 0 }, failed: { jobs: [], runs: [], jobsInAll: 0, runsInAll: 0 }, timers: [], timersInAll: 0, usage: { ...FULL.usage, measured: { attempts: 0, promptChars: 0, wallMs: 0, byRole: [] }, reported: { attempts: 0, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null, byRole: [] } } });
  wholesome("digest", empty);
  for (const said of ["No job waits: none is queued, with a worker or parked.", "Nothing waits for you.", "Nothing failed in the last 24 hours.", "No timer is due.", "No role made an attempt that ended.", "No role reported a usage."]) {
    assert.ok(text(empty).includes(said), `the card says: ${said}`);
  }
  assert.match(empty, /<strong>Measured\.<\/strong> 0 attempt\(s\): running 0, done 2/);
  assert.match(empty, /<strong>Reported by the workers\.<\/strong> No attempt reported a usage\./);
  assert.deepEqual(elements(empty, "table"), [], "a table of no row is no table");
  assert.deepEqual(buttons(empty), {});
  // One of another shape under the key of the digest: a part lacking, a list that is no list, an item without a field the card draws, a count that is no number.
  const other = [
    { at: "2026-12-13T10:00:00.000Z", since: "2026-12-12T10:00:00.000Z", hours: 24, jobs: {}, timers: [], usage: {} },
    { ...FULL, forYou: undefined },
    { ...FULL, forYou: { ...FULL.forYou, todos: {} } },
    { ...FULL, forYou: { ...FULL.forYou, todos: [{ id: "j-1" }] } },
    { ...FULL, failed: { ...FULL.failed, runs: [{ id: "r-2", pipeline: "brief", status: "rejected", at: "2026-12-13T08:00:00.000Z" }] } },
    { ...FULL, timersInAll: "30" },
    { ...FULL, jobs: { ...FULL.jobs, queued: [] } },
    { ...FULL, runs: { queued: "none" } },
    { ...FULL, usage: { ...FULL.usage, measured: { ...FULL.usage.measured, byRole: [{}] } } },
    { ...FULL, usage: { ...FULL.usage, reported: { ...FULL.usage.reported, byRole: [{ role: "writer", attempts: 1 }] } } },
  ];
  for (const slice of [{}, { digest: "a text" }, { digest: { hello: 1 } }, ...other.map((one) => ({ digest: one }))]) {
    const drawn = drawDigest(r, slice);
    wholesome("digest", drawn);
    assert.match(drawn, /The slice "digest" is not registered, so nothing is said here\./);
  }
  // A list that holds its most says how many more there are; a failure without an error says none of it, and one without a role says no role.
  const more = drawDigest(r, {
    ...FULL,
    failed: {
      jobs: Array.from({ length: 20 }, (_, at) => ({ id: `j-${at + 10}`, title: "A tick", role: "writer", attempts: 1, at: "2026-12-13T09:00:00.000Z", error: "" })),
      runs: [],
      jobsInAll: 45,
      runsInAll: 0,
    },
  });
  assert.match(more, /Jobs that failed, the newest first \(45\):<\/p>[\s\S]*and 25 more<\/p>/);
  assert.doesNotMatch(more, /in all/, "what failed says its count in all in the head of its list, and no other way");
  // What waits and what is due: how many there are in all in the head of the list, and how many more there are, and where they are read.
  const fuller = drawDigest(r, { ...FULL, forYou: { ...FULL.forYou, todosInAll: 14, runsInAll: 13 }, timersInAll: 30 });
  wholesome("digest", fuller);
  assert.match(fuller, /To-dos, the oldest first \(14 in all\):<\/p>/);
  assert.match(fuller, /and 13 more, on the board<\/p>/);
  assert.match(fuller, /Runs at a gate, the one that has waited the longest first \(13 in all\):<\/p>/);
  assert.match(fuller, /and 12 more, on the Runs card<\/p>/);
  assert.match(fuller, /and 29 more, on the Timers card<\/p>/);
  assert.match(fuller, /A server that runs fires them at its next look\./);
  // Twenty of the jobs that failed, and the to-do, the run and the timer the card had already.
  assert.equal(Object.keys(buttons(more)).length, 23);
  const bare = drawDigest(r, { ...FULL, failed: { jobs: [{ id: "j-7", title: "A tick", role: null, attempts: 1, at: "2026-12-13T09:00:00.000Z", error: "" }], runs: [], jobsInAll: 1, runsInAll: 0 } });
  assert.match(bare, /A tick, 1 attempt\(s\) <span class="small muted">2026-12-13 09:00Z<\/span><\/li>/);
});

test("the slice of the Digest card is the digest of the same company, as the command `digest` prints it; the card on a server draws it", async (t) => {
  const r = await rig(t);
  const job = r.queue.enqueue({ id: nextId(r.ctx, "job"), kind: "task", role: "writer", title: "Writes a file", prompt: "Write the file.", task: ["Write the file."], writes: [{ path: "company/a.md", shape: "Whatever is asked" }], origin: "operator" });
  r.queue.lease(job.id, "ann");
  assert.deepEqual(r.document().slices.digest, digestOf(r.ctx));
  assert.deepEqual([r.document().slices.digest as Digest].map((one) => [one.hours, one.jobs.leased]), [[DIGEST_HOURS, { writer: 1 }]]);
  const rendered = r.render().digest as string;
  wholesome("digest", rendered);
  assert.match(rendered, /<p>The last 24 hours, at \d{4}-\d{2}-\d{2} \d{2}:\d{2}Z\.<\/p>/);
  assert.match(rendered, /<tr><td>writer<\/td><td>0<\/td><td>1<\/td><td>0<\/td><\/tr>/);
});
