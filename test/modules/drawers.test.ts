// The drawers (§7.12, tests 19 and 22): each kernel drawer card loads its item and renders, and an
// id nobody knows gives undefined; the drawer of a job shows the whole prompt, to copy, and takes
// no lease to read it or to copy it; the drawer of a run shows the whole tail of a stage's log,
// where its card shows the last lines; and the drawer of a job names the to-dos its report opened.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { literal } from "../core/helpers/check.ts";
import { json } from "../core/helpers/request.ts";
import { execute, nextId, tx } from "../../src/core/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { elements, read, text } from "./helpers/markup.ts";
import { asks, buttons, ESCAPED, forbidden, rows, unsaid } from "./helpers/page.ts";
import { HOSTILE, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const KINDS = ["job", "run", "role", "timer", "event"] as const;

/** A company where everything happened. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled; rendered: Record<string, string> }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made, rendered: r.render() };
}

test("19. each kernel drawer card loads its item and renders; an id nobody knows gives undefined", async (t) => {
  const { r, made, rendered } = await full(t);
  const newest = r.document().state.events[0];
  assert.ok(newest !== undefined);
  const known: [kind: string, id: string, title: string][] = [
    ["job", made.jobs.ready.id, `${made.jobs.ready.id}: ${made.jobs.ready.title}`],
    ["run", made.runs.running.id, `Run ${made.runs.running.id}`],
    ["role", "writer", `Writer ${HOSTILE} (writer)`],
    ["timer", "routine", "Routine (routine)"],
    ["event", String(newest.id), `Event ${newest.id}`],
  ];
  for (const [kind, id, title] of known) {
    const found = r.drawer(kind, id);
    assert.ok(found !== undefined, `the drawer ${kind} of ${id}`);
    assert.equal(found.title, title);
    assert.equal(typeof found.html, "string");
    assert.ok(found.html.trim() !== "", `the drawer ${kind} renders something`);
    assert.deepEqual(unsaid(found.html), [], `drawer ${kind}`);
    assert.deepEqual(forbidden(found.html), [], `drawer ${kind}`);
  }
  // Every job and every run the fixture made has its drawer: a tick, a task and a to-do in every state.
  for (const job of Object.values(made.jobs)) assert.ok(r.drawer("job", job.id) !== undefined, job.id);
  for (const run of Object.values(made.runs)) assert.ok(r.drawer("run", run.id) !== undefined, run.id);
  // An id nobody knows gives undefined: no drawer is drawn for it.
  const unknown: [kind: string, id: string][] = [
    ["job", "j-nope"],
    ["job", ""],
    ["job", "../etc"],
    ["run", "r-nope"],
    ["role", "nobody"],
    ["timer", "nope"],
    ["event", "999999999"],
    ["event", "not-a-number"],
    ["event", "-1"],
  ];
  for (const [kind, id] of unknown) assert.equal(r.drawer(kind, id), undefined, `${kind} ${id}`);
  assert.equal(r.drawer("nonesuch", "x"), undefined);
  // The kernel has the five drawers, and each is reached from a card by the address the page asks.
  const drawers = r.registry.cards.flatMap((card) => (card.slot === "drawer" ? [card.kind] : []));
  assert.deepEqual(drawers.sort(), [...KINDS].sort());
  const asked = new Set(Object.values(rendered).flatMap((markup) => asks(markup).drawer.map((one) => one.split("/")[3])));
  assert.deepEqual([...asked].sort(), [...KINDS].sort());
});

/** The drawer of a job of the fixture, read; what stands under one heading of it, up to the next. */
function drawerOf(r: Rig, id: string): { title: string; html: string } {
  const found = r.drawer("job", id);
  assert.ok(found !== undefined, `the drawer of the job ${id}`);
  return found;
}
const under = (html: string, heading: string): string => html.split(`<h3>${heading}</h3>`)[1]?.split("<h3>")[0] ?? "";

test("22. the drawer card job shows the whole prompt with a data-copy-text that holds it, and takes no lease", async (t) => {
  const { r, made } = await full(t);
  for (const name of ["ready", "backoff", "failed", "tick queued"] as const) {
    const job = made.jobs[name];
    // A prompt of more than one line, with the characters markup is made of: it comes out whole.
    const prompt = job.prompt;
    assert.ok(prompt !== null && prompt.includes("\n") && prompt.includes('"') && prompt.includes("<angle>"));
    const before = r.queue.get(job.id);
    const found = drawerOf(r, job.id);
    const whole = read(found.html);
    assert.deepEqual(whole.copies, [prompt]);
    assert.deepEqual(whole.pre, [prompt]);
    const copy = whole.buttons.find((one) => one.label === "Copy prompt");
    assert.deepEqual(copy === undefined ? undefined : [copy.attrs["data-copy-text"], copy.attrs.type, "data-post" in copy.attrs], [prompt, "button", false]);
    // The drawer asks the page for no POST at all: reading a job changes nothing (§6.15).
    assert.deepEqual(asks(found.html).post, []);
    // Its task, its files and its error.
    assert.deepEqual(elements(under(found.html, "The task").split("</ol>")[0] ?? "", "li").map((one) => text(one.inner)), job.task);
    assert.deepEqual(elements(under(found.html, "The files it writes").split("</ul>")[0] ?? "", "li").map((one) => text(one.inner)), job.writes);
    if (job.error !== null) assert.ok(text(found.html).includes(job.error));
    // Asked of the server, it answers what the card rendered; the job is as it was, and so is the log.
    const events = r.document().state.events.length;
    const answer = await r.get(`/api/drawer/job/${job.id}`);
    assert.equal(answer.status, 200);
    const body = json(answer) as { ok: boolean; kind: string; id: string; title: string; html: string };
    assert.deepEqual([body.ok, body.kind, body.id, body.title, body.html], [true, "job", job.id, found.title, found.html]);
    assert.deepEqual(r.queue.get(job.id), before);
    assert.equal(r.document().state.events.length, events);
  }

  // What a job had accepted: the file, its size, when, and the way to read it on the page.
  const done = made.jobs.done;
  const result = under(drawerOf(r, done.id).html, "The result");
  assert.match(text(result), new RegExp(`^${literal(done.writes[0])}, \\d+ bytes, accepted \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}Z\\. Read it on the page$`));
  assert.equal(elements(result, "a")[0]?.attrs.href, "/media/writer/done.md");
  assert.match(text(under(drawerOf(r, made.jobs.ready.id).html, "The result")), /^Nothing was accepted yet\.$/);
  // Where a job came from: a task a manager's worker delegated, and a to-do opened over a job.
  assert.match(text(drawerOf(r, made.jobs.delegated.id).html), /It was delegated in j-\d+\./);
  const child = r.queue.openTodo({ title: "A to-do over a job", origin: "operator", parentId: done.id });
  assert.match(text(drawerOf(r, child.id).html), new RegExp(`It came from ${done.id}\\.`));
  // A job queued by the operator alone says nothing of a parent.
  assert.doesNotMatch(text(drawerOf(r, made.jobs.ready.id).html), /It came from|It was delegated in/);

  // A to-do has no prompt to copy: the lines asked of the operator are all it has.
  const open = read(drawerOf(r, made.jobs["to-do open"].id).html);
  assert.deepEqual(open.copies, []);
  assert.deepEqual(open.buttons.filter((one) => one.label === "Copy prompt"), []);
  assert.match(open.text, /A to-do has no prompt: the lines above are all that is asked\./);
  assert.deepEqual(elements(under(open.markup, "What is asked of you").split("</ol>")[0] ?? "", "li").map((one) => text(one.inner)), made.jobs["to-do open"].task);
  assert.match(open.text, /The files it writes None: a to-do writes no file\./);
});

test("the log of a stage is shown as text: the last lines on the card, the whole tail in the drawer of the run, with the stage's attempts and its time", async (t) => {
  const { r, made } = await full(t);
  const run = made.runs.running;
  // A log longer than the card shows, as an engine writes it line by line; its last line is a text a worker wrote.
  const lines = [...Array.from({ length: 7 }, (_, at) => `line ${at + 1}`), `the worker wrote ${HOSTILE}`];
  tx(r.ctx.ledger, () => execute(r.ctx.ledger, "UPDATE stages SET log = ? WHERE runId = ? AND name = ?", [lines.join("\n"), run.id, "draft"]));
  const card = read(r.render().runs as string);
  const found = r.drawer("run", run.id);
  assert.ok(found !== undefined, "the drawer of the running run");
  const drawer = read(found.html);
  // Five lines on the card, the newest of the log; all of them in the drawer.
  assert.deepEqual(card.pre, [lines.slice(-5).join("\n")]);
  assert.deepEqual(drawer.pre, [lines.join("\n")]);
  assert.equal(card.markup.includes("<script"), false);
  assert.ok(card.markup.includes(ESCAPED), "the line a worker wrote is shown as the text it is");
  // What is said of the stage (§6.3.4): its kind, its attempts, and how long a job stage waited.
  assert.ok(card.text.includes("running job · attempt 1 · waited 2 min 0 s"), card.text.slice(0, 300));
});

test("a report that asks for the operator opens a to-do when its job is accepted (§6.7), and the drawer of the job names it", async (t) => {
  const { r } = await full(t);
  const job = r.queue.enqueue({ id: nextId(r.ctx, "job"), kind: "task", role: "writer", title: "Asks for the operator", prompt: "Write the report.", task: ["Write the report."], writes: [{ path: "company/reports/writer/ask.md", shape: "A report" }], origin: "operator" });
  const file = join(r.world.root, job.writes[0]);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "# Report\n\nWritten.\n\n- needs the operator: Check the numbers again.\n");
  r.queue.lease(job.id, "ann");
  const done = await r.queue.complete(job.id, job.writes[0]);
  const todo = done.result?.todos[0];
  assert.ok(todo !== undefined, "the protocol opened a to-do for the line that asks");
  // The drawer of the job names the to-do its report opened, one click away; the drawer of the to-do names the job it came from.
  const result = under(drawerOf(r, job.id).html, "The result");
  assert.ok(text(result).includes("Its report opened 1 to-do(s) for the operator:"), text(result));
  assert.equal(buttons(result)[todo]?.["data-drawer"], `/api/drawer/job/${todo}`);
  assert.match(text(drawerOf(r, todo).html), new RegExp(`It came from ${job.id}\\.`));
});

test("the drawer of a job offers Wake a worker where a worker can be woken — on a job that waits, and only when the company gives the command (§6.12) — and the settings card says what the command is", async (t) => {
  // Without the command there is no control, whatever the job.
  const plain = await rig(t);
  const made = await fill(plain);
  for (const job of Object.values(made.jobs)) {
    assert.equal(read(drawerOf(plain, job.id).html).forms.some((one) => text(one.inner) === "Wake a worker"), false, `${job.id} is ${job.status}`);
  }

  const WAKE = ["{node}", "company/wakers/wake.mjs", "{job}"];
  const waking = await rig(t, { world: { company: { commands: { wake: WAKE } } } });
  const all = await fill(waking);
  const statuses = new Set<string>();
  for (const job of Object.values(all.jobs)) {
    statuses.add(job.status);
    const control = read(drawerOf(waking, job.id).html).forms.find((one) => text(one.inner) === "Wake a worker");
    assert.equal(control !== undefined, job.status === "queued", `${job.id} is ${job.status}`);
    if (control !== undefined) {
      // It asks the page for the row of the wake and says what follows an ok answer; it asks for nothing first, for nothing is ended.
      assert.deepEqual([control.attrs["data-post"], control.attrs["data-toast"], "data-confirm" in control.attrs], [`/api/jobs/${job.id}/wake`, "A worker was woken", false]);
    }
  }
  assert.equal(statuses.has("queued"), true, "a job that waits was gone through");
  // The settings card names the command as the line it is; without one, it says there is none.
  const said = (r: Rig): string[] | undefined => rows(r.render().settings as string).find((cells) => cells[0] === "The wake command");
  assert.deepEqual([said(waking), said(plain)], [["The wake command", WAKE.join(" ")], ["The wake command", "none: no worker is woken from the page"]]);
});
