// The board (§7.12, test 18): four columns and two forms; on each job the acts the ledger takes,
// each asking the page for a path of §6.16; Take leases as the worker `page`; Park is on a task and
// on no tick. An act is offered exactly where the queue takes it (§6.2.9, §6.2.10): the lists here
// are those of the queue's own refusals. At the end two rules of every kernel card, read here
// because the board is where the controls are: none submits a form by accident, and no paragraph
// of one holds a block.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { json } from "../core/helpers/request.ts";
import type { JobHandout } from "../../src/jobs/index.ts";
import type { JobView } from "../../src/jobs/index.ts";
import { fill } from "./helpers/company.ts";
import type { Filled } from "./helpers/company.ts";
import { elements, read, says, withClass } from "./helpers/markup.ts";
import type { Tag } from "./helpers/markup.ts";
import { buttons, field, jobItem, misplaced } from "./helpers/page.ts";
import { rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/** The names of the operator's acts on a job, as a button reads. */
const ACTS: readonly string[] = ["Take", "Cancel", "Retry", "Park", "Done", "Open"];

/** The statuses from which the queue takes each act (jobs/operator.ts): a cancel, a retry of a task, a park of a task, a to-do done. */
const CANCELABLE: readonly string[] = ["queued", "leased", "parked", "failed", "open"];
const RETRYABLE: readonly string[] = ["queued", "parked", "failed"];
const PARKABLE: readonly string[] = ["queued", "failed"];

/** A company where everything happened. */
async function full(t: TestContext): Promise<{ r: Rig; made: Filled; rendered: Record<string, string> }> {
  const r = await rig(t);
  const made = await fill(r);
  return { r, made, rendered: r.render() };
}

/** The ids of the jobs in a column, in the order the column shows them. */
function idsIn(column: Tag, jobs: readonly JobView[]): string[] {
  return jobs.map((job) => job.id).filter((id) => column.inner.includes(`>${id} · `));
}

/** The acts a job's item offers, by their buttons. */
function actsOf(markup: string, id: string): Record<string, Record<string, string>> {
  const found = buttons(jobItem(markup, id).inner);
  return Object.fromEntries(Object.entries(found).filter(([label]) => ACTS.includes(label)));
}

test("18. the board's card has the four columns and the forms; a job's buttons carry the paths of §6.16; Take leases as the worker page; Park is on a task and on no tick", async (t) => {
  const { r, made, rendered } = await full(t);
  const board = rendered.board as string;
  const { state } = r.document();

  // Four columns by their names, each holding the jobs of its statuses, in the order of the state (§6.19).
  const columns = withClass(board, "div", "column");
  assert.deepEqual(
    columns.map((one) => says(one.inner, "h3")[0]),
    ["Queued (5)", "Running (2)", "For you (1)", "Done (9)"],
  );
  const names = (ids: string[]): (string | undefined)[] => ids.map((id) => state.jobs.find((job) => job.id === id)?.title.split(" <script")[0] as string | undefined);
  assert.deepEqual(names(idsIn(columns[0], state.jobs)), ["tick queued", "ready", "delegated", "backoff", "parked"]);
  assert.deepEqual(names(idsIn(columns[1], state.jobs)), ["leased", "tick leased"]);
  assert.deepEqual(names(idsIn(columns[2], state.jobs)), ["Approve the brief"]);
  assert.deepEqual(names(idsIn(columns[3], state.jobs)), ["tick passed", "tick cancelled", "tick done", "A to-do that is cancelled", "A to-do that is done", "cancelled", "done", "tick failed", "failed"]);
  // Every job of the state is on the board, once: a tick is a row of the one queue too (§6.2.1).
  const shown = columns.flatMap((one) => idsIn(one, state.jobs));
  assert.equal(shown.length, state.jobs.length);
  assert.equal(new Set(shown).size, shown.length);

  // The two forms, with the fields of §6.16: a task is a role's; a to-do is a title.
  const forms = read(board).forms;
  assert.deepEqual(
    forms.map((one) => one.attrs["data-post"]),
    ["/api/tasks", "/api/todos"],
  );
  const [task, todo] = forms;
  assert.equal(field(task, "role")?.name, "select");
  assert.deepEqual(elements(field(task, "role")?.inner ?? "", "option").map((one) => one.attrs.value), ["", "writer", "editor"]);
  assert.ok("required" in (field(task, "role")?.attrs ?? {}));
  assert.equal(field(task, "title")?.attrs.type, "text");
  assert.equal(field(task, "task")?.name, "textarea");
  assert.ok("required" in (field(todo, "title")?.attrs ?? {}));
  assert.equal(field(todo, "note")?.attrs.type, "text");

  // A job in every state, with the acts the queue takes from it, each asking for its path of §6.16.
  const expected: Record<string, string[]> = {
    ready: ["Take", "Cancel", "Retry", "Park", "Open"],
    delegated: ["Take", "Cancel", "Retry", "Park", "Open"],
    backoff: ["Cancel", "Retry", "Park", "Open"],
    parked: ["Cancel", "Retry", "Open"],
    leased: ["Cancel", "Open"],
    failed: ["Cancel", "Retry", "Park", "Open"],
    done: ["Open"],
    cancelled: ["Open"],
    "tick queued": ["Take", "Cancel", "Open"],
    "tick leased": ["Cancel", "Open"],
    "tick failed": ["Cancel", "Open"],
    "tick done": ["Open"],
    "tick cancelled": ["Open"],
    "tick passed": ["Open"],
    "to-do open": ["Cancel", "Done", "Open"],
    "to-do done": ["Open"],
    "to-do cancelled": ["Open"],
  };
  // Every job the fixture made is gone through: none is left to chance.
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(made.jobs).sort());
  for (const [name, labels] of Object.entries(expected)) {
    const job = made.jobs[name] as JobView;
    const acts = actsOf(board, job.id);
    assert.deepEqual(Object.keys(acts), labels, `${name} (${job.status})`);
    const base = `/api/jobs/${job.id}`;
    // Take: the page leases as its own worker, and the prompt comes with the lease (§6.13).
    assert.deepEqual(acts.Take === undefined ? undefined : [acts.Take["data-post"], JSON.parse(acts.Take["data-body"] as string), acts.Take["data-copy-path"]], acts.Take === undefined ? undefined : [`${base}/lease`, { as: "page" }, "job.prompt"]);
    // Cancel asks first; of a job a worker holds it says that the worker is not stopped (J11).
    assert.deepEqual(
      acts.Cancel === undefined ? undefined : [acts.Cancel["data-post"], acts.Cancel["data-confirm"], "data-body" in acts.Cancel],
      acts.Cancel === undefined
        ? undefined
        : [`${base}/cancel`, job.status === "leased" ? `Ask to cancel ${job.id}? The worker that holds it is not stopped: the job ends when it reports or when its lease runs out.` : `Cancel ${job.id}?`, false],
    );
    assert.equal(acts.Retry?.["data-post"], acts.Retry === undefined ? undefined : `${base}/retry`);
    assert.equal(acts.Park?.["data-post"], acts.Park === undefined ? undefined : `${base}/park`);
    assert.equal(acts.Done?.["data-post"], acts.Done === undefined ? undefined : `${base}/done`);
    assert.equal(acts.Open?.["data-drawer"], `/api/drawer/job/${job.id}`);
    assert.equal(acts.Open === undefined ? undefined : "data-post" in acts.Open, acts.Open === undefined ? undefined : false);
  }

  // On the board and in the queue: each act exactly where the queue takes it, and nowhere else. The queue shows the ticks alone.
  const { now } = state;
  for (const [id, markup] of [["board", board], ["queue", rendered.queue as string]] as const) {
    for (const job of state.jobs.filter((one) => id === "board" || one.kind === "tick")) {
      const acts = actsOf(markup, job.id);
      const offered = (label: string): boolean => acts[label] !== undefined;
      const at = `${id}: ${job.kind} ${job.id} ${job.status}`;
      // A tick is never parked and never retried by itself: it is its run's (§6.2.10). The queue offers neither: a tick is its run's to hold.
      assert.equal(offered("Park"), id === "board" && job.kind === "task" && PARKABLE.includes(job.status), `Park on ${at}`);
      assert.equal(offered("Retry"), id === "board" && job.kind === "task" && RETRYABLE.includes(job.status), `Retry on ${at}`);
      assert.equal(offered("Cancel"), CANCELABLE.includes(job.status) && !job.cancelRequested, `Cancel on ${at}`);
      assert.equal(offered("Done"), job.kind === "todo" && job.status === "open", `Done on ${at}`);
      assert.equal(offered("Take"), job.status === "queued" && job.availableAt !== null && job.availableAt <= now, `Take on ${at}`);
      assert.ok(offered("Open"), `Open on ${at}`);
      if (job.runId !== null) assert.equal(buttons(jobItem(markup, job.id).inner).run?.["data-drawer"], `/api/drawer/run/${job.runId}`);
    }
  }
  // A to-do is never taken: it has no prompt to hand to a worker.
  assert.equal(actsOf(board, made.jobs["to-do open"].id).Take, undefined);

  // Take, as the page carries it out: the button's own path and body, with the token, lease the job as the worker `page`.
  const ready = made.jobs.ready as JobView;
  const take = actsOf(board, ready.id).Take;
  assert.ok(take !== undefined);
  const answer = await r.post(take["data-post"] as string, JSON.parse(take["data-body"] as string));
  assert.equal(answer.status, 200);
  const body = json(answer) as { ok: boolean; job: JobHandout };
  assert.equal(body.ok, true);
  assert.equal(body.job.id, ready.id);
  assert.equal(body.job.leasedBy, "page");
  // The path the button names to copy holds the whole prompt.
  assert.equal(body.job.prompt, r.queue.get(ready.id)?.prompt);
  assert.equal(r.queue.get(ready.id)?.status, "leased");
  assert.equal(r.queue.get(ready.id)?.leasedBy, "page");
});

test("a column shows fifty jobs at the most, and says how many more there are", async (t) => {
  const r = await rig(t);
  for (let at = 0; at < 55; at += 1) r.queue.openTodo({ title: `To-do number ${at}`, origin: "operator" });
  const board = r.render().board as string;
  const [queued, running, yours, done] = withClass(board, "div", "column");
  assert.equal(says(yours.inner, "h3")[0], "For you (55)");
  assert.equal(elements(yours.inner, "li").length, 50);
  assert.match(says(yours.inner, "p").at(-1) ?? "", /^and 5 more$/);
  for (const other of [queued, running, done]) assert.equal(elements(other.inner, "li").length, 0);
});

test("a control of a kernel card never submits a form by accident: every button says its type, and only a form's own submits", async (t) => {
  let looked = 0;
  for (const [name, markup] of await everywhere(t)) {
    const whole = read(markup);
    // Where a form's content begins in the whole markup: a button's place in it is read from there.
    const inside = new Set(whole.forms.flatMap((form) => elements(form.inner, "button").map((one) => markup.indexOf(">", form.at) + 1 + one.at)));
    for (const one of whole.buttons) {
      looked += 1;
      if (inside.has(one.at)) {
        assert.equal(one.attrs.type, "submit", `${name}: "${one.label}" submits its form`);
        // A button in a form that asked the page for something of its own would send two asks for one click.
        assert.equal("data-post" in one.attrs || "data-drawer" in one.attrs, false, `${name}: "${one.label}" asks only by its form`);
      } else {
        assert.equal(one.attrs.type, "button", `${name}: "${one.label}" submits nothing`);
      }
    }
  }
  assert.ok(looked > 100, "the buttons of every card and drawer were looked at");
});

test("no paragraph, no button and no span of a kernel card holds a block: the page closes it there, and what follows would stand somewhere else", async (t) => {
  // The reader finds each, so that an empty answer below is the cards' and not the reader's.
  assert.deepEqual(
    misplaced("<p>a<div>b</div></p><span><button><ul><li>x</li></ul></button></span><li><p>well placed</p><pre>and so is this</pre></li>"),
    ["<p> holds <div", "<button> holds <ul", "<span> holds <ul"],
  );
  for (const [name, markup] of await everywhere(t)) assert.deepEqual(misplaced(markup), [], name);
});

/** The HTML of every kernel card and of the five drawers of a full company, each named: what a rule of every card is read against. */
async function everywhere(t: TestContext): Promise<[name: string, markup: string][]> {
  const { r, made, rendered } = await full(t);
  const newest = String(r.document().state.events[0]?.id ?? "1");
  const ids = [made.jobs.ready.id, made.runs.running.id, "writer", "routine", newest];
  const drawers = ["job", "run", "role", "timer", "event"].map((kind, at): [string, string] => {
    const html = r.drawer(kind, ids[at] as string)?.html;
    assert.ok(html !== undefined, `the drawer ${kind} of ${ids[at]}`);
    return [`the drawer ${kind}`, html];
  });
  return [...Object.entries(rendered), ...drawers];
}
