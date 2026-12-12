// The controls of the cards through the real server: what a button or a form asks of the page is
// what the ledger takes. Each ask is read from the card as the page reads it (§7.2) and sent as the
// page sends it, with the token; then the card is drawn again, and what it shows is what became of it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { json } from "../core/helpers/request.ts";
import { ROUTES } from "../../src/http/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { elements, read, says, text, withClass } from "./helpers/markup.ts";
import type { Tag } from "./helpers/markup.ts";
import { asks, buttons, jobItem } from "./helpers/page.ts";
import { rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

type Answer = { status: number; body: Record<string, unknown> };
type Control = Record<string, string>;

/** A company where everything happened, every card rendered. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled; rendered: Record<string, string> }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made, rendered: r.render() };
}

/** As the page carries a click out (§7.2): the POST a control asks for, with the body it names and the token. */
async function press(r: Rig, control: Control): Promise<Answer> {
  const path = control["data-post"];
  assert.ok(path !== undefined, "the control asks the page for a POST");
  const answer = await r.post(path, JSON.parse(control["data-body"] ?? "{}"));
  return { status: answer.status, body: json(answer) as Record<string, unknown> };
}

/** As the page carries a form's submit out (§7.2): its fields by name, with what the operator wrote. */
async function submit(r: Rig, form: Tag, written: Record<string, unknown>): Promise<Answer> {
  const path = form.attrs["data-post"];
  assert.ok(path !== undefined, "the form asks the page for a POST");
  const names = ["input", "textarea", "select"].flatMap((tag) => elements(form.inner, tag)).map((one) => one.attrs.name);
  for (const name of Object.keys(written)) assert.ok(names.includes(name), `the form has a field named ${name}`);
  const answer = await r.post(path, written);
  return { status: answer.status, body: json(answer) as Record<string, unknown> };
}

/** Whether a path as a card asks it is a path as a row of §6.16 names it: a `{name}` takes any word. What a card asks for is a POST. */
function names(asked: string, row: { method: string; path: string }): boolean {
  if (row.method !== "POST") return false;
  const mine = asked.split("/").slice(1);
  const theirs = row.path.split("/").slice(1);
  return theirs.length === mine.length && theirs.every((part, at) => (part.startsWith("{") ? mine[at] !== undefined && mine[at] !== "" : part === mine[at]));
}

/** The row of §6.16 a control's path names. */
function rowOf(path: string): { path: string; body: string } {
  const row = ROUTES.find((one) => names(path, one));
  assert.ok(row !== undefined, `${path} is a path of §6.16`);
  return row;
}

/** The words a row's body names, as its description in the table gives them. */
const wordsOf = (row: { body: string }): string[] => row.body.match(/[A-Za-z]+/g) ?? [];

/** The fields a form has, by name, in their order. */
const fieldsOf = (form: Tag): string[] => ["input", "textarea", "select"].flatMap((tag) => elements(form.inner, tag)).map((one) => one.attrs.name as string);

const ACTS = ["Take", "Cancel", "Retry", "Park", "Done"] as const;
const ON_A_JOB = [...ACTS, "Open"];

test("on a job: every act the board offers, the queue takes through the server", async (t) => {
  // How many jobs of the fixture offer each act: the table of test 18 of board.test.ts.
  const offered: Record<string, number> = { Take: 3, Cancel: 10, Retry: 5, Park: 4, Done: 1 };
  for (const act of ACTS) {
    const { r, made, rendered } = await full(t);
    let pressed = 0;
    for (const job of Object.values(made.jobs)) {
      const control = buttons(jobItem(rendered.board as string, job.id).inner)[act];
      if (control === undefined) continue;
      pressed += 1;
      const { status, body } = await press(r, control);
      assert.deepEqual([status, body.ok, (body.job as { id: string }).id], [200, true, job.id], `${act} ${job.id}`);
      const after = body.job as Record<string, unknown>;
      if (act === "Take") assert.deepEqual([after.status, after.leasedBy, typeof after.prompt], ["leased", "page", "string"]);
      if (act === "Cancel") {
        // A job a worker holds is asked, and ends when the worker reports (J11); any other ends at once (J10).
        if (job.status === "leased") assert.equal(after.cancelRequested, true);
        else assert.equal(after.status, "cancelled");
      }
      if (act === "Retry") assert.deepEqual([after.status, after.attempts, after.error], ["queued", 0, null]);
      if (act === "Park") assert.deepEqual([after.status, after.availableAt], ["parked", null]);
      if (act === "Done") assert.equal(after.status, "done");
    }
    assert.equal(pressed, offered[act], `${act} is offered on ${offered[act]} jobs`);
    // The page is drawn again from the state the server answers: what ended is no longer offered.
    const state = await r.state();
    const board = (state.cards.find((card) => card.id === "board") as { html: string }).html;
    for (const job of state.jobs) {
      const again = buttons(jobItem(board, job.id).inner);
      const said = `on ${job.id}, ${job.kind} ${job.status}`;
      assert.equal(again.Take !== undefined, job.status === "queued" && job.availableAt !== null && job.availableAt <= state.now, `Take ${said}`);
      assert.equal(again.Park !== undefined, job.kind === "task" && (job.status === "queued" || job.status === "failed"), `Park ${said}`);
      assert.equal(again.Done !== undefined, job.kind === "todo" && job.status === "open", `Done ${said}`);
      assert.notEqual(again.Open, undefined, `Open ${said}`);
    }
  }
});

test("what a control sends is what its row takes: a button with no body goes to a row that takes none; a form's fields are the row's names", async (t) => {
  const { r, made, rendered } = await full(t);
  const drawers = [
    ["job", made.jobs.ready.id],
    ["run", made.runs.waiting.id],
    ["role", "writer"],
    ["timer", "routine"],
    ["event", "1"],
  ].map(([kind, id]) => r.drawer(kind, id)?.html ?? "");
  let looked = 0;
  for (const markup of [...Object.values(rendered), ...drawers]) {
    for (const control of read(markup).buttons) {
      const path = control.attrs["data-post"];
      if (path === undefined) continue;
      looked += 1;
      const row = rowOf(path);
      // A button with no body sends `{}`: its row takes an empty body (the to-do's Done takes a note, or nothing: §6.16).
      if (control.attrs["data-body"] === undefined) assert.ok(row.body === "{}" || row.path === "/api/jobs/{id}/done", `"${control.label}" sends what ${row.path} takes`);
      else {
        for (const key of Object.keys(JSON.parse(control.attrs["data-body"]) as object)) assert.ok(wordsOf(row).includes(key), `${key} is a field of ${row.path}`);
      }
    }
    for (const form of read(markup).forms) {
      looked += 1;
      const path = form.attrs["data-post"] as string;
      const row = rowOf(path);
      if (row.path === "/api/settings/{section}") {
        // The fields of a section of the settings are its own (§6.23).
        const section = r.sections.find((one) => one.id === path.split("/").at(-1));
        assert.ok(section !== undefined);
        assert.deepEqual(fieldsOf(form), section.fields.map((one) => one.key));
        continue;
      }
      for (const name of fieldsOf(form)) assert.ok(wordsOf(row).includes(name), `${name} is a field of ${row.path}`);
    }
  }
  // The cards of a full company carry about ninety controls that ask the page for something.
  assert.ok(looked > 80, `every control of every card and drawer was looked at (${looked})`);
});

test("the forms of the board queue a task and open a to-do, as the page sends them", async (t) => {
  const r = await rig(t);
  const [task, todo] = read(r.render().board as string).forms;
  // A task is a role's: the role chosen, and a title and a task of the operator's own.
  const own = await submit(r, task, { role: "writer", title: "From the page", task: "Write it now." });
  assert.equal(own.status, 200);
  const queued = own.body.job as Record<string, unknown>;
  assert.deepEqual([queued.kind, queued.status, queued.role, queued.origin, queued.title, queued.task], ["task", "queued", "writer", "operator", "From the page", ["Write it now."]]);
  // With the title and the task left empty, the role's default task is what is asked.
  const byDefault = await submit(r, task, { role: "writer" });
  assert.equal(byDefault.status, 200);
  assert.deepEqual((byDefault.body.job as { task: string[] }).task, ["Write today's report."]);
  // A to-do is a title, with a note for the operator.
  const opened = await submit(r, todo, { title: "A to-do from the page", note: "Written on the page" });
  assert.equal(opened.status, 200);
  const open = opened.body.job as Record<string, unknown>;
  assert.deepEqual([open.kind, open.status, open.origin, open.note], ["todo", "open", "operator", "Written on the page"]);
  // The board shows them where they belong, with what may be done to them.
  const board = r.render().board as string;
  assert.deepEqual(
    withClass(board, "div", "column").map((one) => says(one.inner, "h3")[0]),
    ["Queued (2)", "Running (0)", "For you (1)", "Done (0)"],
  );
  const first = buttons(jobItem(board, String(queued.id)).inner);
  assert.deepEqual(Object.keys(first).filter((one) => ON_A_JOB.includes(one)), ["Take", "Cancel", "Retry", "Park", "Open"]);
  const toDo = buttons(jobItem(board, String(open.id)).inner);
  assert.deepEqual(Object.keys(toDo).filter((one) => ON_A_JOB.includes(one)), ["Cancel", "Done", "Open"]);
  // The new task is taken from the page, and its prompt comes back to be copied.
  const taken = await press(r, first.Take);
  assert.equal(taken.status, 200);
  assert.equal((taken.body.job as { prompt: string }).prompt, String(queued.prompt));
});

test("on a run: Start a run, and Cancel, Continue, Reject and Retry, each where the status of the run is its own", async (t) => {
  // One company for each act, that none depends on another.
  const starting = await full(t);
  const form = read(starting.rendered.runs as string).forms[0];
  assert.equal(form.attrs["data-post"], "/api/runs");
  const started = await submit(starting.r, form, { pipeline: "brief" });
  assert.deepEqual([started.status, (started.body.run as Record<string, unknown>).pipeline, (started.body.run as Record<string, unknown>).status], [200, "brief", "queued"]);
  // With no pipeline chosen, the first of the file is started.
  const first = await submit(starting.r, form, {});
  assert.equal((first.body.run as Record<string, unknown>).pipeline, "brief");

  /** The acts a run is offered, by the last word of the path each asks for; the same on its card and in its drawer. */
  const actsOf = (r: Rig, id: string): string[] => {
    const of = (markup: string): string[] => asks(markup).post.filter((path) => path.startsWith(`/api/runs/${id}/`));
    const onCard = of(r.render().runs as string);
    assert.deepEqual(of(r.drawer("run", id)?.html ?? ""), onCard, `the run ${id} is offered the same acts on its card and in its drawer`);
    return onCard.map((path) => path.split("/").at(-1) as string);
  };
  // A run that ended in any other way is offered nothing.
  const ended = await full(t);
  for (const run of [ended.made.runs.done, ended.made.runs.rejected, ended.made.runs.cancelled]) assert.deepEqual(actsOf(ended.r, run.id), [], run.id);

  // A waiting run is offered Continue and Reject, the two ways out of its gate (§6.3.8), and Cancel; a queued one Cancel alone; a failed one Retry.
  const cases: [act: string, of: (made: Filled) => string, becomes: string, offered: string[], after: string[]][] = [
    ["continue", (made) => made.runs.waiting.id, "queued", ["continue", "cancel", "reject"], ["cancel"]],
    ["reject", (made) => made.runs.waiting.id, "rejected", ["continue", "cancel", "reject"], []],
    ["cancel", (made) => made.runs.running.id, "cancelled", ["cancel"], []],
    ["retry", (made) => made.runs.failed.id, "queued", ["retry"], ["cancel"]],
  ];
  for (const [act, of, becomes, offered, after] of cases) {
    const { r, made } = await full(t);
    const id = of(made);
    assert.deepEqual(actsOf(r, id), offered, `${id} is offered ${offered.join(", ")}`);
    let answer: Answer;
    if (act === "reject") {
      // Reject is a form, with a note the operator may leave empty; it asks first.
      const reject = read(r.drawer("run", id)?.html ?? "").forms[0];
      assert.ok(reject !== undefined);
      assert.deepEqual([reject.attrs["data-post"], "data-confirm" in reject.attrs, fieldsOf(reject)], [`/api/runs/${id}/reject`, true, ["note"]]);
      answer = await submit(r, reject, { note: "Not good enough" });
    } else {
      const control = buttons(r.drawer("run", id)?.html ?? "")[act[0].toUpperCase() + act.slice(1)];
      assert.ok(control !== undefined, act);
      if (act === "cancel") assert.match(control["data-confirm"] ?? "", /Its ticks in the queue are cancelled, and a worker that holds one is asked to stop\./);
      answer = await press(r, control);
    }
    assert.deepEqual([answer.status, (answer.body.run as Record<string, unknown>).status], [200, becomes], act);
    assert.deepEqual(actsOf(r, id), after, `${id} after ${act}`);
    if (act === "cancel") assert.equal(r.queue.get(made.jobs["tick leased"].id)?.cancelRequested, true);
  }
});

test("on a timer: On, Off, the four forms of a spec and Fire now; on a role: Run now", async (t) => {
  const r = await rig(t);
  /** The item of the routine on the card of the timers, drawn again. */
  const routine = (): Tag => {
    const found = elements(withClass(r.render().timers as string, "ul", "list")[0]?.inner ?? "", "li").find((one) => text(withClass(one.inner, "span", "mono")[0]?.inner ?? "") === "routine");
    assert.ok(found !== undefined);
    return found;
  };
  const switchOf = (item: Tag): string => text(withClass(item.inner, "span", "pill")[0]?.inner ?? "");

  // A timer starts off (§6.4.7); On and Off are the operator's word on it.
  assert.equal(switchOf(routine()), "off");
  const turned = await press(r, buttons(routine().inner).On);
  assert.deepEqual([turned.status, (turned.body.timer as { enabled: boolean }).enabled, switchOf(routine())], [200, true, "on"]);
  const off = await press(r, buttons(routine().inner).Off);
  assert.deepEqual([off.status, (off.body.timer as { enabled: boolean }).enabled, switchOf(routine())], [200, false, "off"]);

  // The four forms: each sends its kind with the fields that kind uses, and nothing else (§6.4.1).
  const specs: [written: Record<string, unknown>, words: RegExp][] = [
    [{ kind: "interval", everyMinutes: 45 }, /every 45 min/],
    [{ kind: "daily", time: "10:15" }, /daily at 10:15/],
    [{ kind: "weekly", weekday: 3, time: "18:45" }, /weekly on Wednesday at 18:45/],
    [{ kind: "one-shot", at: "2026-05-01T09:00:00Z" }, /at 2026-05-01T09:00:00\.000Z/],
  ];
  const forms = read(routine().inner).forms;
  assert.equal(forms.length, 4);
  for (const [at, [written, words]] of specs.entries()) {
    assert.equal(forms[at].attrs["data-post"], "/api/timers/routine");
    // What the form sends as it stands is its kind with the value it shows.
    assert.equal(forms[at].sent.kind, written.kind);
    const answer = await submit(r, forms[at], written);
    assert.equal(answer.status, 200, String(written.kind));
    const spec = (answer.body.timer as { spec: Record<string, unknown> }).spec;
    assert.equal(spec.kind, written.kind);
    for (const [key, value] of Object.entries(written)) if (key !== "at") assert.deepEqual(spec[key], value);
    assert.match(text(routine().inner), words);
  }
  // A value a kind does not take is refused with the timers' own words, and the timer is as it was.
  const before = r.timers.get("routine");
  const wrong = await submit(r, read(routine().inner).forms[1], { kind: "daily", time: "9:00" });
  assert.deepEqual([wrong.status, wrong.body.ok], [400, false]);
  assert.match(String(wrong.body.error), /time must be "HH:MM", from 00:00 to 23:59 \(got "9:00"\)/);
  assert.deepEqual(r.timers.get("routine"), before);

  // Fire now runs the timer's action as it runs when it is due, and asks first (§6.4.6).
  const fire = buttons(routine().inner)["Fire now"];
  assert.match(fire["data-confirm"] ?? "", /Run routine now\? Its action runs as it does when the timer is due, and the schedule does not move\./);
  const fired = await press(r, fire);
  assert.equal(fired.status, 200);
  const firing = fired.body.firing as { id: string; dueAt: string | null; result: unknown };
  assert.deepEqual([firing.id, firing.dueAt, firing.result !== undefined], ["routine", null, true]);
  assert.match(text(routine().inner), /last fired /);

  // Run now queues a task of the role (§6.16): its default task, or a text of the operator's own.
  const runNow = read(r.render().roles as string).forms.find((one) => one.attrs["data-post"] === "/api/roles/writer/run");
  assert.ok(runNow !== undefined);
  assert.deepEqual(fieldsOf(runNow), ["title", "task"]);
  const byDefault = await submit(r, runNow, {});
  const task = byDefault.body.job as Record<string, unknown>;
  assert.deepEqual([byDefault.status, task.kind, task.status, task.role, task.origin, task.task], [200, "task", "queued", "writer", "role", ["Write today's report."]]);
  const own = await submit(r, runNow, { title: "Run now from the page", task: "Do this now." });
  assert.deepEqual([(own.body.job as Record<string, unknown>).title, (own.body.job as { task: string[] }).task], ["Run now from the page", ["Do this now."]]);
});

test("Stop server asks first, is refused without the token, and is asked of the composition root once with it", async (t) => {
  const { r, rendered } = await full(t);
  const stop = buttons(rendered.health as string)["Stop server"];
  assert.deepEqual([stop["data-post"], "data-body" in stop], ["/api/stop", false]);
  assert.match(stop["data-confirm"] ?? "", /Stop the server\? The runs that go on are taken up where they stand at the next start\./);
  const refused = await r.post("/api/stop", {}, null);
  assert.equal(refused.status, 403);
  assert.equal(r.stops(), 0);
  const answer = await press(r, stop);
  assert.deepEqual([answer.status, answer.body, r.stops()], [200, { ok: true }, 1]);
});
