// The pieces a card's controls are made of (src/modules/kernel/parts.ts, and the form of a timer's
// spec in lines.ts): how a path is named, what a control asks the page for, how a moment and a time
// are said, and that what a form hints the browser is what the server keeps. Each rule is written
// here once, so it is checked here once, apart from the cards that use it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, iso } from "../../src/core/index.ts";
import { json } from "../core/helpers/request.ts";
import { html, raw } from "../../src/modules/index.ts";
import { asking, at, button, eventsOf, form, joined, lasted, moment, opener, PAGE, page, pill } from "../../src/modules/kernel/parts.ts";
import { elements, read, withClass } from "./helpers/markup.ts";
import { field } from "./helpers/page.ts";
import { rig } from "./helpers/rig.ts";

const text = (markup: unknown): string => String(markup);

test("at(): the address that names parts, each as one word of an address; a colon stays a colon; what cannot be named gives undefined", () => {
  assert.equal(at("api", "drawer", "timer", "role:writer"), "/api/drawer/timer/role:writer");
  // Whatever is in a name is encoded, so the server reads it back as the same name and as one part.
  assert.equal(at("api", "jobs", "a/b c?d#e"), "/api/jobs/a%2Fb%20c%3Fd%23e");
  assert.equal(at("api", "drawer", "job", "<script>alert(1)</script>"), "/api/drawer/job/%3Cscript%3Ealert(1)%3C%2Fscript%3E");
  assert.equal(at("api", "drawer", "job", "j-3"), "/api/drawer/job/j-3");
  assert.equal(at(), "/");
  // A lone surrogate is no text an address can carry: the item is not named, and no control is drawn for it.
  assert.equal(at("api", "jobs", "j-\ud800"), undefined);
});

test("a control is drawn only for a path of this page, and asks in the attributes the page knows", () => {
  // The attributes of §6.15, each escaped as any text, so the page reads back what was written.
  const take = button("Take", { path: "/api/jobs/j-3/lease", body: { as: PAGE }, copy: "job.prompt", toast: 'The job is with the page: its "prompt" is copied', confirm: "Take it?" }, "primary", "small");
  assert.equal(
    text(take),
    '<button type="button" class="primary small" data-post="/api/jobs/j-3/lease" data-body="{&quot;as&quot;:&quot;page&quot;}" data-copy-path="job.prompt" data-toast="The job is with the page: its &quot;prompt&quot; is copied" data-confirm="Take it?">Take</button>',
  );
  // The page reads the body back as the JSON that was written.
  assert.deepEqual(JSON.parse(read(text(take)).buttons[0]?.attrs["data-body"] ?? "null"), { as: "page" });
  const plain = button("Cancel", { path: "/api/jobs/j-3/cancel" });
  assert.equal(text(plain), '<button type="button" data-post="/api/jobs/j-3/cancel">Cancel</button>');
  // A label is a text.
  assert.equal(text(button("<b>", { path: "/api/x" })), '<button type="button" data-post="/api/x">&lt;b&gt;</button>');
  // A path that is not one of this page makes no control.
  for (const path of ["javascript:alert(1)", "//elsewhere.test/x", "http://elsewhere.test/x", "/api/a b", "/api/a\"b", "/api/a`b", "", "api/x"]) {
    assert.equal(text(button("X", { path })), "", path);
    assert.equal(text(form({ path })), '<form data-post="#">', path);
  }
  // The form's opening tag carries what its answer is to do.
  assert.equal(text(form({ path: "/api/settings/queue", toast: "Queue saved" })), '<form data-post="/api/settings/queue" data-toast="Queue saved">');
  assert.equal(text(asking({ path: "/api/x" })), ' data-post="/api/x"');
  // An opener names the drawer of one item, whatever is in its id, and its label is a text.
  assert.equal(text(opener("job", "a/b", "<j-3>")), '<button type="button" class="small" data-drawer="/api/drawer/job/a%2Fb">&lt;j-3&gt;</button>');
  assert.equal(opener("job", "\ud800"), undefined);
});

test("joined(): markup items with a text between; the text is escaped and the markup is not", () => {
  assert.equal(text(joined([html`<b>a</b>`, html`<i>${"<c>"}</i>`], " · ")), "<b>a</b> · <i>&lt;c&gt;</i>");
  assert.equal(text(joined([raw("<hr />")], "<>")), "<hr />");
  assert.equal(text(joined([], ", ")), "");
});

test("moment() and lasted(): a moment as a person reads it, a time in words, and nothing where there is none", () => {
  assert.equal(moment("2026-01-15T09:05:00.000Z"), "2026-01-15 09:05Z");
  assert.equal(moment(null), "");
  assert.equal(moment(undefined), "");
  // A text of another shape, as a row changed by hand may hold, is shown as it is.
  assert.equal(moment("yesterday"), "yesterday");
  assert.equal(lasted(340), "340 ms");
  assert.equal(lasted(12_000), "12 s");
  assert.equal(lasted(184_000), "3 min 4 s");
  assert.equal(lasted(7_500_000), "2 h 5 min");
  assert.equal(lasted(0), "0 ms");
  assert.equal(lasted(null), "");
  assert.equal(lasted(Number.NaN), "");
  assert.equal(lasted(undefined), "");
});

test("pill() and page(): a status word as the style sheet reads it; the HTML of a card as a plain string", () => {
  assert.equal(text(pill("done")), '<span class="pill done">done</span>');
  assert.equal(text(pill("queued", "off")), '<span class="pill queued">off</span>');
  // A word is escaped: it can name a class and nothing more.
  assert.equal(text(pill('x" onclick="y')), '<span class="pill x&quot; onclick=&quot;y">x&quot; onclick=&quot;y</span>');
  assert.equal(typeof page(html`<p>${"<x>"}</p>`), "string");
  assert.equal(page(html`<p>${"<x>"}</p>`), "<p>&lt;x&gt;</p>");
});

test("eventsOf(): the events of one job or of one run, oldest first, the newest `most` of them, read from the log itself", async (t) => {
  const r = await rig(t);
  const job = r.queue.enqueue({ id: "j-events", kind: "task", role: "writer", title: "Events", prompt: "p", task: ["t"], writes: [{ path: "company/reports/writer/events.md", shape: "s" }], origin: "operator" });
  for (let n = 0; n < 7; n += 1) addEvent(r.ctx.ledger, { at: iso(r.ctx.clock()), kind: "desk.step", message: `step ${n}`, jobId: n % 2 === 0 ? job.id : null, runId: null, data: { n, rough: "<x>&'" } });
  const ofJob = eventsOf(r.ctx, "jobId", job.id);
  // What the queue wrote of the job comes first, it being the oldest; then the steps that name the job, in their order.
  assert.deepEqual(
    ofJob.map((one) => one.kind),
    ["job.created", "desk.step", "desk.step", "desk.step", "desk.step"],
  );
  const steps = ofJob.filter((one) => one.kind === "desk.step");
  assert.deepEqual(
    steps.map((one) => one.message),
    ["step 0", "step 2", "step 4", "step 6"],
  );
  // What an event carries is read back as it was written.
  assert.deepEqual(
    steps.map((one) => one.data),
    [{ n: 0, rough: "<x>&'" }, { n: 2, rough: "<x>&'" }, { n: 4, rough: "<x>&'" }, { n: 6, rough: "<x>&'" }],
  );
  assert.ok(ofJob.every((one) => one.jobId === job.id));
  assert.deepEqual(eventsOf(r.ctx, "runId", "r-none"), []);
  // The newest `most`, oldest first among them.
  const three = eventsOf(r.ctx, "jobId", job.id, 3);
  assert.deepEqual(
    three.map((one) => one.message),
    ["step 2", "step 4", "step 6"],
  );
  // More than a hundred: the newest hundred are given, the oldest of them first.
  for (let n = 7; n < 127; n += 1) addEvent(r.ctx.ledger, { at: iso(r.ctx.clock()), kind: "desk.step", message: `step ${n}`, jobId: job.id, runId: null });
  const hundred = eventsOf(r.ctx, "jobId", job.id);
  assert.equal(hundred.length, 100);
  assert.deepEqual(
    hundred.slice(0, 2).map((one) => one.message),
    ["step 27", "step 28"],
  );
  assert.equal(hundred.at(-1)?.message, "step 126");
  assert.equal(hundred.some((one) => one.kind === "job.created"), false);
});

test("the form of an interval hints the browser with the bounds the timers keep (§6.4.1): at them the server sets the spec, beyond them it refuses", async (t) => {
  const r = await rig(t);
  // The form only hints; the server is the one that refuses. The two numbers are the timers' own rule, written again for the browser: this is where the two are held to each other.
  const first = elements(withClass(r.render().timers as string, "ul", "list")[0]?.inner ?? "", "li")[0];
  const interval = read(first?.inner ?? "").forms[0];
  assert.ok(interval !== undefined, "the first form of a timer is the one of an interval");
  const minutes = field(interval, "everyMinutes");
  const least = Number(minutes?.attrs.min);
  const most = Number(minutes?.attrs.max);
  assert.ok(Number.isInteger(least) && Number.isInteger(most) && 0 < least && least < most);
  const set = async (everyMinutes: number): Promise<number> => (await r.post("/api/timers/routine", { kind: "interval", everyMinutes })).status;
  assert.deepEqual([await set(least), await set(most)], [200, 200]);
  // The words of the refusal are the timers' own, and the timer is as it was.
  const before = r.timers.get("routine");
  for (const outside of [least - 1, most + 1]) {
    const answer = await r.post("/api/timers/routine", { kind: "interval", everyMinutes: outside });
    assert.deepEqual([answer.status, /everyMinutes/.test(String((json(answer) as { error?: string }).error))], [400, true], String(outside));
  }
  assert.deepEqual(r.timers.get("routine"), before);
});
