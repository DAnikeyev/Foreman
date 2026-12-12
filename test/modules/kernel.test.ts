// The kernel's cards (§7.12): nine modules in the order of the page; each card
// renders on an empty company and on a full one; every text a person or a model wrote comes out
// escaped; every link is one of this page; and nothing is there that the page's policy refuses.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { configError } from "../core/helpers/check.ts";
import { nextId } from "../../src/core/index.ts";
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

test("12. every kernel module has an id and a title; their ids are the nine of §6.15; their orders rise as in the table", () => {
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
  assert.deepEqual(registry.slices.map((slice) => slice.id), ["usage"]);
  assert.equal(registry.routes.length, 0);
  assert.equal(registry.healthChecks.length, 0);
  assert.deepEqual(registry.list(), KERNEL_MODULES);
  // Nobody stands in for a card, a drawer or a slice of the kernel's.
  const card: MainCard = { slot: "main", id: "board", title: "Another board", order: 999, render: () => raw("<p>x</p>") };
  const drawer: DrawerCard = { slot: "drawer", kind: "job", load: () => 1, title: () => "x", render: () => raw("<p>x</p>") };
  configError(() => registry.register({ id: "company", title: "Company", cards: [card] }), /^the module "company": the card "board" is registered twice$/);
  configError(() => registry.register({ id: "company", title: "Company", cards: [{ ...card, id: "own" }, drawer] }), /^the module "company": the drawer of the kind "job" is registered twice$/);
  configError(() => registry.register({ id: "company", title: "Company", slices: [{ id: "usage", read: () => 1 }] }), /^the slice "usage" is registered twice$/);
  // The one slice is not a key of the document, which is the kernel's to fill (§6.19).
  assert.equal(KERNEL_STATE_KEYS.includes("usage"), false);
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
