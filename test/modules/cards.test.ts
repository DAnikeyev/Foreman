// What the cards say: a role's schedule and what it manages, every spec in words, a form for every
// section of the settings (§7.12); what the health card says of the transport and
// what the tick queue lists; and that the page stays open on a company whose file is empty or wrong.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { json } from "../core/helpers/request.ts";
import type { FieldDef, Settings } from "../../src/core/index.ts";
import { nextId } from "../../src/core/index.ts";
import { moduleApi } from "../../src/modules/index.ts";
import { loadPipelines, startRun } from "../../src/pipeline/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { DESK_SECTION, makeDesk } from "./helpers/desk.ts";
import { elements, read, says, text, withClass } from "./helpers/markup.ts";
import type { Tag } from "./helpers/markup.ts";
import { buttons, field, misplaced } from "./helpers/page.ts";
import { HOSTILE, MANAGER, rig, ROLE } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";
import type { TransportState } from "../../src/transports/index.ts";

/** A company where everything happened. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made };
}

/** The item of one timer on the timers card, by the id its heading names. */
function timerItem(markup: string, id: string): Tag {
  const found = elements(withClass(markup, "ul", "list")[0]?.inner ?? "", "li").find((one) => text(withClass(one.inner, "span", "mono")[0]?.inner ?? "") === id);
  assert.ok(found !== undefined, `the timer ${id} is on the card`);
  return found;
}

/** Whether the item shows its timer as on or off: the word of its pill. */
const switchOf = (item: Tag): string => text(withClass(item.inner, "span", "pill")[0]?.inner ?? "");

test("20. the roles card shows a role's schedule and what it manages; the timers card shows the spec in words", async (t) => {
  const { r } = await full(t);
  // A role: its name, its purpose, its charter, what it manages and by whom it is managed (§6.10), its waiting tasks and its last one.
  const roles = read(r.render().roles as string);
  assert.ok(roles.text.includes(`Writer ${HOSTILE} writer`));
  assert.ok(roles.text.includes(`Writes the report ${HOSTILE}.`));
  assert.ok(roles.text.includes("Charter: company/roles/writer/charter.md"));
  assert.ok(roles.text.includes("The operator granted it no role. It is granted to editor."));
  assert.ok(roles.text.includes("The operator granted it writer. It is granted to no role."));
  assert.ok(roles.text.includes("Charter: none, so the task is all that is asked of it"));
  assert.match(roles.text, /\d+ of its tasks wait for a worker\. Its last task: j-\d+ queued/);
  // A role that names no transport: the one in force serves it (§6.12).
  assert.equal(roles.text.split("Its transport: none named; the one in force serves it.").length, 3, "said of each of the two roles");
  // Its schedule, on its own part of the card: the spec in words, whether it is on, on and off, and the forms of a spec, each to the timer's own path.
  const [writer, editor] = elements(withClass(roles.markup, "ul", "list")[0]?.inner ?? "", "li");
  for (const [item, role] of [
    [writer, "writer"],
    [editor, "editor"],
  ] as const) {
    const own = read(item.inner);
    const acts = buttons(item.inner);
    assert.ok(own.text.includes("Schedule off daily at 09:00"));
    assert.deepEqual([acts.On["data-post"], JSON.parse(acts.On["data-body"])], [`/api/timers/role:${role}`, { enabled: true }]);
    assert.deepEqual([acts.Off["data-post"], JSON.parse(acts.Off["data-body"])], [`/api/timers/role:${role}`, { enabled: false }]);
    // A role's schedule is set here; it is fired from the card of the timers. The way to the role's drawer is here too.
    assert.equal(acts["Fire now"], undefined);
    assert.equal(acts.Open["data-drawer"], `/api/drawer/role/${role}`);
    assert.deepEqual(own.forms.map((one) => one.attrs["data-post"]), [`/api/timers/role:${role}`, `/api/timers/role:${role}`, `/api/timers/role:${role}`, `/api/timers/role:${role}`, `/api/roles/${role}/run`]);
    assert.deepEqual(own.forms.map((one) => one.sent), [
      { kind: "interval", everyMinutes: 60 },
      { kind: "daily", time: "09:00" },
      { kind: "weekly", weekday: 1, time: "09:00" },
      { kind: "one-shot" },
      {},
    ]);
  }

  // The timers card: every timer of the company, each with on and off, Fire now and the forms of its spec; the last error of one that went wrong.
  const timers = r.render().timers as string;
  const state = r.document().state;
  assert.equal(withClass(timers, "ul", "list").flatMap((one) => elements(one.inner, "li")).length, state.timers.length);
  for (const row of state.timers) {
    const item = timerItem(timers, row.id);
    const own = read(item.inner);
    const acts = buttons(item.inner);
    assert.ok(own.text.includes(row.title));
    assert.deepEqual([acts.On["data-post"], acts.Off["data-post"], acts["Fire now"]["data-post"]], [`/api/timers/${row.id}`, `/api/timers/${row.id}`, `/api/timers/${row.id}/fire`]);
    assert.match(acts["Fire now"]["data-confirm"] ?? "", /Its action runs as it does when the timer is due, and the schedule does not move\./);
    assert.equal(acts.Open["data-drawer"], `/api/drawer/timer/${row.id}`);
    assert.equal(own.forms.length, 4);
  }
  assert.ok(text(timerItem(timers, "routine").inner).includes(`${HOSTILE} could not start`));
  // The error is a text a model or a worker wrote: it is escaped in the markup.
  assert.equal(timerItem(timers, "routine").inner.includes("<script"), false);

  // The spec in words, of each of the four kinds, as the page sets it through the controls the card shows (§6.4.1).
  const routine = (): Tag => timerItem(r.render().timers as string, "routine");
  const said = (): string => text(routine().inner);
  assert.match(said(), /daily at 09:00/);
  assert.equal((await r.post("/api/timers/routine", { kind: "interval", everyMinutes: 45 })).status, 200);
  assert.match(said(), /every 45 min/);
  assert.equal((await r.post("/api/timers/routine", { kind: "one-shot", at: "2026-05-01T09:00:00Z" })).status, 200);
  assert.match(said(), /at 2026-05-01T09:00:00\.000Z/);
  assert.equal((await r.post("/api/timers/role:writer", { kind: "weekly", weekday: 1, time: "08:30" })).status, 200);
  assert.ok(text(timerItem(r.render().timers as string, "role:writer").inner).includes("weekly on Monday at 08:30"));
  // Whether it is on, and when it runs next: a timer starts off (§6.4.7), and turned on it says when it runs next.
  assert.equal(switchOf(routine()), "off");
  assert.doesNotMatch(said(), /next at /);
  assert.equal((await r.post("/api/timers/routine", { enabled: true })).status, 200);
  assert.equal(switchOf(routine()), "on");
  const next = r.timers.get("routine")?.nextRunAt;
  assert.ok(next !== null && next !== undefined);
  assert.ok(said().includes(`next at ${next.slice(0, 10)} ${next.slice(11, 16)}Z`));
});

test("20b. a role that names a transport: the roles card says which, and so does the drawer of a job of that role; a role that names none says so (§6.12)", async (t) => {
  const r = await rig(t, {
    world: {
      roles: { roles: [{ ...ROLE, transport: "review-cli" }, MANAGER] },
      transports: { transports: { "review-cli": { title: "The reviewer's agent", command: ["{node}", "company/workers/review.mjs", "{promptFile}"] } } },
    },
  });
  const roles = read(r.render().roles as string);
  assert.ok(roles.text.includes("Its transport: review-cli."), `the card names the transport of the role: ${roles.text}`);
  assert.ok(roles.text.includes("Its transport: none named; the one in force serves it."), "and says of a role that names none that the one in force serves it");
  // The document says the same to a script: the id, and null where none is named.
  assert.deepEqual((await r.state()).roles.map((role) => role.transport), ["review-cli", null]);
  const queued = await r.post("/api/tasks", { role: "writer" });
  assert.equal(queued.status, 200, queued.text);
  const job = (json(queued) as { job: { id: string } }).job;
  const drawer = read(r.drawer("job", job.id)?.html ?? "");
  assert.ok(drawer.text.includes("Its role names the transport review-cli."), `the drawer of a job of the role: ${drawer.text}`);
  // The drawer of a job of a role that names none says nothing of a transport.
  const other = await r.post("/api/tasks", { role: "editor", task: "Judge the report." });
  assert.equal(other.status, 200, other.text);
  const plain = (json(other) as { job: { id: string } }).job;
  assert.equal(read(r.drawer("job", plain.id)?.html ?? "").text.includes("transport"), false);
});

test("21. the settings card has a form for every section of its context, a section of the kernel and one of a module, with a field for every field; a field of a list is one text", async (t) => {
  // A company module is loaded at the wiring as a composition root loads it: its default export is asked for its module (§6.15).
  const r = await rig(t, { modules: [makeDesk(moduleApi())] });
  assert.equal(r.sections.at(-1), DESK_SECTION);
  const card = read(r.render().settings as string);
  assert.deepEqual(
    card.forms.map((one) => one.attrs["data-post"]),
    r.sections.map((section) => `/api/settings/${section.id}`),
  );
  const values = r.settings();
  for (const [at, section] of r.sections.entries()) {
    const form = card.forms[at];
    assert.ok(text(form.inner).startsWith(section.title));
    assert.deepEqual(
      ["input", "textarea", "select"]
        .flatMap((tag) => elements(form.inner, tag))
        .sort((one, other) => one.at - other.at)
        .map((one) => one.attrs.name),
      section.fields.map((one) => one.key),
    );
    for (const fieldDef of section.fields) {
      const control = field(form, fieldDef.key);
      assert.ok(control !== undefined, `${section.id}.${fieldDef.key} has a control`);
      // What each field is about is said beside it (§6.23), and what is true while a server runs too: the page is the server's own.
      if (fieldDef.about !== undefined) assert.ok(text(form.inner).includes(fieldDef.about));
      if (fieldDef.whileRunning !== undefined) assert.ok(text(form.inner).includes(fieldDef.whileRunning), `${section.id}.${fieldDef.key} says what is true while a server runs`);
      assert.deepEqual(shape(control, fieldDef), shapeOf(fieldDef, values[section.id][fieldDef.key]), `${section.id}.${fieldDef.key} shows the value in force`);
    }
    assert.deepEqual(says(form.inner, "button"), ["Save"]);
    assert.equal(form.attrs["data-toast"], `${section.title} saved`);
  }
  // The transport is read when the server starts: the page, which is the server's own, says beside the field that a change waits for the next start (§6.23).
  const transport = card.forms.find((one) => one.attrs["data-post"] === "/api/settings/transport");
  assert.ok(transport !== undefined);
  assert.deepEqual(
    elements(transport.inner, "span")
      .filter((one) => one.attrs.class === "small caution")
      .map((one) => text(one.inner)),
    ["The transport in force changes at the next start of the server: the one it started with goes on until then. A transport that a role comes to name is started at the next start too."],
  );
  // No other field of the kernel says such a thing.
  for (const form of card.forms) {
    if (form !== transport) assert.deepEqual(elements(form.inner, "span").filter((one) => one.attrs.class === "small caution"), []);
  }
  // A list is one text, its items joined with a comma and a blank (D73): the kernel's backoff and the module's two lists.
  const desk = card.forms.at(-1);
  assert.ok(desk !== undefined);
  assert.deepEqual(desk.sent, { places: "shelf, table", on: true, tone: 0.5, sizes: "1, 2", way: "slow", count: 3 });
  const queue = card.forms.find((one) => one.attrs["data-post"] === "/api/settings/queue");
  assert.ok(queue !== undefined);
  assert.equal(field(queue, "backoffMinutes")?.name, "input");
  assert.equal(field(queue, "backoffMinutes")?.attrs.type, "text");
  assert.equal(typeof queue.sent.backoffMinutes, "string");
  // The form as the page sends it is what the server takes: the whole section stands as it was rendered.
  const kept = await r.post(desk.attrs["data-post"] as string, desk.sent);
  assert.equal(kept.status, 200);
  assert.deepEqual((json(kept) as { settings: Settings }).settings.desk, { places: ["shelf", "table"], on: true, tone: 0.5, sizes: [1, 2], way: "slow", count: 3 });
  // A list written as one text comes to the ledger as a list (§6.23), and the card shows it again as one text.
  const changed = await r.post("/api/settings/desk", { places: "attic, basement,desk", sizes: "4 5", on: false, way: "fast" });
  assert.equal(changed.status, 200);
  assert.deepEqual(r.settings().desk, { places: ["attic", "basement", "desk"], on: false, tone: 0.5, sizes: [4, 5], way: "fast", count: 3 });
  const again = read(r.render().settings as string).forms.at(-1);
  assert.deepEqual(again?.sent, { places: "attic, basement, desk", on: false, tone: 0.5, sizes: "4, 5", way: "fast", count: 3 });
  // A choice is chosen, not written: the options are the field's.
  assert.deepEqual(elements(field(again as Tag, "way")?.inner ?? "", "option").map((one) => one.attrs.value), ["slow", "fast"]);
  assert.ok("selected" in (elements(field(again as Tag, "way")?.inner ?? "", "option")[1]?.attrs ?? {}));
});

test("the health card says of the transport what runs under it, how the last job ended, the last lines it wrote and its last error", async (t) => {
  // A state as a worker's exit leaves it: two jobs under it, the last one ended with a code, and the error of the last time.
  const state: TransportState = {
    id: "bridge",
    running: [
      { jobId: "j-4", attempt: 1, pid: null, startedAt: "2026-01-15T09:00:00.000Z" },
      { jobId: "j-7", attempt: 2, pid: 4242, startedAt: "2026-01-15T09:05:00.000Z" },
    ],
    lastExit: { jobId: "j-3", code: 1, at: "2026-01-15T08:59:00.000Z", tail: `line one\n${HOSTILE}\nline three` },
    lastError: HOSTILE,
  };
  const r = await rig(t, { transport: () => state });
  const health = (): string => r.render().health as string;
  const first = read(health());
  // Each job under the transport is one click from its drawer; the last exit is said with its code, and the error is shown.
  assert.deepEqual(
    Object.entries(buttons(health()))
      .filter(([label]) => label.startsWith("j-"))
      .map(([label, ask]) => [label, ask["data-drawer"]]),
    [
      ["j-4", "/api/drawer/job/j-4"],
      ["j-7", "/api/drawer/job/j-7"],
    ],
  );
  assert.match(first.text, /since 2026-01-15 09:00Z, j-7 since 2026-01-15 09:05Z/);
  assert.match(first.text, /Last exit: j-3 with code 1 at 2026-01-15 08:59Z/);
  assert.ok(first.text.includes(HOSTILE), "the error is shown as the text it is");
  // The last lines a worker wrote are a text of their own: kept line by line, escaped, and no block inside the paragraph above them.
  assert.deepEqual(first.pre, [`line one\n${HOSTILE}\nline three`]);
  assert.equal(/<(script|style)(?=[\s>/])/i.test(health()), false);
  assert.deepEqual(misplaced(health()), []);
  // A job that was stopped has no code, and one that wrote nothing leaves no box.
  state.lastExit = { jobId: "j-5", code: null, at: "2026-01-15T09:10:00.000Z", tail: "" };
  state.lastError = null;
  const second = read(health());
  assert.match(second.text, /Last exit: j-5 with code none at 2026-01-15 09:10Z/);
  assert.deepEqual(second.pre, []);
  assert.equal(second.text.includes("quoted"), false);
});

test("the health card lists every transport the server runs, the one in force first, each with the roles it serves (§6.12)", async (t) => {
  // A server of two transports: the bridge in force, which serves the writer, and one that the editor names.
  const r = await rig(t, {
    transports: () => [
      { id: "bridge", running: [], lastExit: null, lastError: null },
      { id: "review-cli", running: [], lastExit: null, lastError: null },
    ],
    world: {
      roles: { roles: [{ ...MANAGER, transport: "review-cli" }, ROLE] },
      transports: { transports: { "review-cli": { title: "The reviewer's agent", command: ["reviewer", "{promptFile}"] } } },
    },
  });
  const said = text(r.render().health as string);
  assert.match(said, /The transports/);
  assert.match(said, /bridge \(in force; it serves writer\)\s*It started no job yet\./);
  assert.match(said, /review-cli \(it serves editor\)\s*It started no job yet\./);
  assert.ok(said.indexOf("bridge (in force") < said.indexOf("review-cli (it serves"), "the one in force first");
  // What health says, and the document: each with its whole state, the one in force first.
  assert.deepEqual(r.health().transports.map((one) => [one.id, one.inForce, one.roles]), [["bridge", true, ["writer"]], ["review-cli", false, ["editor"]]]);
  const state = await r.state();
  assert.deepEqual(state.transports.map((one) => one.id), ["bridge", "review-cli"]);
  assert.deepEqual(state.transport, state.transports[0]);

  // One transport alone is said as it was, with the roles it serves: here both, for neither names another.
  const alone = await rig(t);
  assert.match(text(alone.render().health as string), /The transport\s+bridge \(in force; it serves writer, editor\)\s*It started no job yet\./);
  assert.deepEqual((await alone.state()).transports.map((one) => one.id), ["bridge"]);
});

test("the tick queue lists the ticks alone: those with a worker, those that wait, and the last twenty that ended, the newest first", async (t) => {
  const r = await rig(t);
  const run = startRun(r.ctx, { pipeline: "brief", origin: "operator" });
  /** A job of the writer, as the pipeline or the operator queues it: a tick of the run, or a task. */
  const job = (kind: "tick" | "task", title: string): string =>
    r.queue.enqueue({
      id: nextId(r.ctx, "job"),
      kind,
      role: "writer",
      title,
      prompt: "Write the draft.",
      task: ["Write the draft."],
      writes: [{ path: "company/reports/writer/draft.md", shape: "A report" }],
      origin: kind === "tick" ? "pipeline" : "operator",
      runId: kind === "tick" ? run.id : null,
      stage: kind === "tick" ? "draft" : null,
    }).id;
  // Twenty-three ticks that ended one after another, a second apart, so that the last twenty are told from the first three; a to-do ended among them.
  const oldest = [job("tick", "Tick number 1"), job("tick", "Tick number 2"), job("tick", "Tick number 3")];
  const ended = [...oldest, r.queue.openTodo({ title: "A to-do that ended", origin: "operator" }).id, ...Array.from({ length: 20 }, (_, at) => job("tick", `Tick number ${4 + at}`))];
  for (const id of ended) {
    r.world.clock.advance(1000);
    r.queue.cancel(id);
  }
  job("task", "A task is not a tick");
  r.queue.openTodo({ title: "A to-do is not a tick", origin: "operator" });
  job("tick", "A tick that waits");
  /** The titles of the jobs in the list under the heading that begins so. */
  const under = (heading: string): string[] => {
    const part = (r.render().queue as string).split("<h3>").find((one) => one.startsWith(heading)) ?? "";
    return elements(part, "li").map((one) => text(withClass(one.inner, "div", "title")[0]?.inner ?? ""));
  };
  assert.deepEqual(under("With a worker"), []);
  assert.deepEqual(under("Waiting for one"), ["A tick that waits"]);
  // The three oldest that ended are left out, the to-dos with them: numbers 4 to 23, the newest first.
  assert.deepEqual(
    under("The last 20"),
    Array.from({ length: 20 }, (_, at) => `Tick number ${23 - at}`),
  );
  assert.match(text(r.render().queue as string), /The last 20 that ended \(20\)/);
});

test("the page stays open on a company whose file is empty or wrong: each card renders, says what it can, and the runs card names what is wrong with the pipeline file", async (t) => {
  // No role at all: a task is a role's, so there is no form for one; the routine alone has a timer.
  const bare = await rig(t, { world: { roles: { roles: [] } } });
  const rendered = bare.render();
  assert.equal(read(rendered.roles as string).text, "No role is in company/config/roles.json.");
  assert.match(read(rendered.board as string).text, /No role is in company\/config\/roles\.json: a task is a role's\. Add a role to the file to queue one\./);
  assert.deepEqual(
    read(rendered.board as string).forms.map((one) => one.attrs["data-post"]),
    ["/api/todos"],
  );
  assert.deepEqual(
    withClass(rendered.timers as string, "ul", "list")
      .flatMap((one) => elements(one.inner, "li"))
      .map((one) => text(withClass(one.inner, "span", "mono")[0]?.inner ?? "")),
    ["routine"],
  );

  // A pipeline file that cannot be read: health has it for a wrong file (§6.20), the runs card names the place and goes on.
  for (const pipelines of [{ pipelines: [{ id: "broken" }] }, { pipelines: [] }]) {
    const r = await rig(t, { world: { pipelines } });
    const wrong = (() => {
      try {
        loadPipelines(r.ctx);
        return undefined;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    })();
    assert.ok(wrong !== undefined, "the file is refused by the pipeline's own reading");
    for (const [id, markup] of Object.entries(r.render())) {
      assert.equal(typeof markup, "string", id);
      assert.equal(/undefined|\[object Object\]|NaN/.test(text(markup)), false, id);
    }
    const runs = read(r.render().runs as string).text;
    assert.ok(runs.startsWith(wrong), runs.slice(0, 160));
    assert.match(runs, /No run is going on\./);
    assert.match(runs, /No run has ended yet\./);
    assert.ok(r.health().findings.some((finding) => finding.code === "config.invalid"));
  }
});

/** How a control shows its value, whatever its tag: a number, a text, whether it is ticked, or what a select has chosen. */
function shape(control: Tag, fieldDef: FieldDef): unknown {
  if (control.name === "select") return { select: elements(control.inner, "option").filter((one) => "selected" in one.attrs).map((one) => one.attrs.value) };
  if (fieldDef.type === "boolean") return { ticked: "checked" in control.attrs };
  return { type: control.name === "textarea" ? "textarea" : control.attrs.type, value: control.attrs.value };
}

/** What the control of a field must show for a value in force. */
function shapeOf(fieldDef: FieldDef, value: unknown): unknown {
  if (fieldDef.options !== undefined) return { select: [value] };
  if (fieldDef.type === "boolean") return { ticked: value === true };
  // A number is written as a number is written; a list as one text, its items joined with `, `.
  const shown = Array.isArray(value) ? value.join(", ") : String(value);
  return { type: fieldDef.type === "string" || fieldDef.type.endsWith("[]") ? "text" : "number", value: shown };
}
