import assert from "node:assert/strict";
import { test } from "node:test";
import { Page } from "./helpers/page.ts";
import type { Answer } from "./helpers/page.ts";

const CANCEL = '<button data-post="/api/jobs/j-7/cancel" data-body="{&quot;as&quot;: &quot;page&quot;}">Cancel</button>';
const SETTINGS = `<form data-post="/api/settings/limits">
  <input name="root" value=""><input name="tries" type="number" value="3">
  <label><input name="dryRun" type="checkbox"> Dry run</label>
  <select name="days" multiple><option value="1" selected>1</option><option value="7" selected>7</option><option value="30">30</option></select>
  <button>Save</button>
</form>`;
const CHOOSING = `<form data-post="/api/tasks">
  <input name="note" value=""><input name="count" type="number" value=""><input name="locked" value="kept" disabled>
  <label><input type="radio" name="kind" value="tick"> tick</label>
  <label><input type="radio" name="kind" value="task" checked> task</label>
  <select name="who"><option value="">Anyone</option><option value="writer">Writer</option></select>
  <button>Send</button>
</form>`;

/** A page that started with one card: the state was asked for once and nothing else. */
async function opened(html: string, options: Parameters<typeof Page.open>[0] = {}): Promise<Page> {
  const page = await Page.open(options);
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [{ id: "one", title: "One", order: 1, html }] };
  await page.start();
  return page;
}
/** Every POST as the path it went to and the body it carried. */
const posts = (page: Page): (string | unknown)[][] => page.asked("POST").map((one) => [one.path, JSON.parse(one.body ?? "null")]);

test("8: a click on [data-post] sends one POST to that path, with the token in the header the meta tag names and the body from data-body", async () => {
  const page = await opened(CANCEL, { token: "another-token", tokenHeader: "X-Other-Header" });
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.asked("POST"), [
    {
      path: "/api/jobs/j-7/cancel",
      method: "POST",
      headers: { "X-Other-Header": "another-token", "Content-Type": "application/json" },
      body: JSON.stringify({ as: "page" }),
    },
  ]);
  // Then the state is loaded again; a GET carries the token never.
  assert.equal(page.asked("GET", "/api/state").length, 2);
  for (const get of page.asked("GET")) assert.deepEqual([get.body, Object.keys(get.headers)], [null, ["Accept"]]);
  assert.deepEqual(page.toasts(), []);
  await page.click(page.inCard("one", "[data-post]"));
  assert.equal(page.asked("POST").length, 2);
});

test("9: a form with data-post sends its fields: a text, a number, a checkbox that is off, and a select with multiple", async () => {
  const page = await opened(SETTINGS);
  const field = (selector: string) => page.inCard("one", selector);
  field("input[name=root]").value = "alpha";
  field("input[name=tries]").value = "5";
  // A press in a field of the form is no submit.
  await page.click(field("input[name=root]"));
  assert.deepEqual(posts(page), []);
  // A press on its button submits once.
  await page.click(field("button"));
  assert.deepEqual(posts(page), [["/api/settings/limits", { root: "alpha", tries: 5, dryRun: false, days: ["1", "7"] }]]);
  assert.equal(page.asked("GET", "/api/state").length, 2);
});

test("9: an empty text and an empty number are left out, a disabled field is not sent, a radio sends the one ticked and a select that takes one sends a text", async () => {
  const page = await opened(CHOOSING);
  const field = (selector: string) => page.inCard("one", selector);
  const event = await page.submit(field("form"));
  // The browser would load the form's address as a page: the POST is the shell's.
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(posts(page), [["/api/tasks", { kind: "task" }]]);
  field("input[value=tick]").checked = true;
  field("select").value = "writer";
  field("input[name=note]").value = "writer, editor";
  await page.submit(field("form"));
  assert.deepEqual(posts(page)[1], ["/api/tasks", { note: "writer, editor", kind: "tick", who: "writer" }]);
});

test("9: a button is no field, named or not: what a form sends is what the contract lists", async () => {
  const page = await opened('<form data-post="/api/tasks"><input name="title" value="a"><button name="save" value="Save">Save</button><button type="reset" name="clear">Clear</button></form>');
  await page.click(page.inCard("one", "button"));
  assert.deepEqual(posts(page), [["/api/tasks", { title: "a" }]]);
});

test("a button with data-post inside a form acts at the click, once, and the form is not submitted; a link with data-post leaves the page where it is", async () => {
  const inside = '<form data-post="/api/tasks"><input name="title" value="kept"><button data-post="/api/tasks/clear" data-body="{}">Clear</button></form>';
  const page = await opened(`${inside}<a href="/elsewhere" data-post="/api/thing" data-body="{}">Do it</a>`);
  const field = (selector: string) => page.inCard("one", selector);
  const onButton = await page.click(field("button"));
  assert.equal(onButton.defaultPrevented, true);
  assert.deepEqual(posts(page), [["/api/tasks/clear", {}]]);
  const onLink = await page.click(field("a"));
  assert.equal(onLink.defaultPrevented, true);
  assert.deepEqual(posts(page), [["/api/tasks/clear", {}], ["/api/thing", {}]]);
  assert.equal(field("input[name=title]").value, "kept");
});

test("10: data-confirm with a no: nothing is sent, from a button or from a form", async () => {
  const page = await opened(
    `${CANCEL.replace("data-body", 'data-confirm="Cancel j-7?" data-body')}<form data-post="/api/tasks" data-confirm="Queue it?"><input name="title" value=""><button>Queue</button></form>`,
  );
  page.answer = false;
  await page.click(page.inCard("one", "button"));
  assert.deepEqual(page.confirmations, ["Cancel j-7?"]);
  await page.submit(page.inCard("one", "form"));
  assert.deepEqual(page.confirmations, ["Cancel j-7?", "Queue it?"]);
  assert.deepEqual(page.calls.length, 1);
  page.answer = true;
  await page.submit(page.inCard("one", "form"));
  assert.deepEqual(posts(page), [["/api/tasks", {}]]);
});

test("11: an answer with ok: false shows its error in a toast, and nothing is loaded again", async () => {
  const page = await opened(CANCEL);
  const refuse = (answer: Answer): Promise<unknown> => {
    page.answers["POST /api/jobs/j-7/cancel"] = answer;
    return page.click(page.inCard("one", "[data-post]"));
  };
  await refuse({ status: 409, body: { ok: false, error: "j-7 is queued, not leased" } });
  assert.deepEqual(page.toasts(), ["j-7 is queued, not leased"]);
  assert.equal(page.toastLines()[0].className, "toast error");
  // The same of a refusal that comes with the status of a success, of one the status alone tells, and of a server that cannot be reached.
  await refuse({ body: { ok: false, error: "refused all the same" } });
  await refuse({ status: 500 });
  await refuse({ status: 503, raw: "<html>down</html>" });
  await refuse({ reject: new TypeError("fetch failed") });
  assert.deepEqual(page.toasts(), [
    "j-7 is queued, not leased",
    "refused all the same",
    "the server answered 500 to /api/jobs/j-7/cancel",
    "the server answered 503 to /api/jobs/j-7/cancel",
    "the server cannot be reached: fetch failed",
  ]);
  assert.equal(page.asked("GET", "/api/state").length, 1);
  // A refusal leaves nothing stuck: every press reached the server.
  assert.equal(page.asked("POST").length, 5);
});

test("12: an ok answer loads the state again, copies job.prompt of the answer, and shows the text of data-toast", async () => {
  const page = await opened('<button data-post="/api/jobs/next" data-copy-path="job.prompt" data-toast="The prompt is copied: give it to your worker.">Take a job</button>', {
    clipboard: "ok",
  });
  page.answers["POST /api/jobs/next"] = { body: { ok: true, job: { id: "j-9", prompt: "Do the thing, then report." } } };
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.copied, ["Do the thing, then report."]);
  assert.deepEqual(page.toasts(), ["The prompt is copied: give it to your worker."]);
  assert.deepEqual(page.asked("GET", "/api/state").map((one) => one.headers.Accept), ["application/json", "application/json"]);
});

test("a value that is not a text is copied as JSON; when there was nothing at the path the toast of the card is not shown", async () => {
  const page = await opened('<button data-post="/api/jobs/next" data-copy-path="job" data-toast="Copied">Take a job</button>', { clipboard: "ok" });
  page.answers["POST /api/jobs/next"] = { body: { none: true } };
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.copied, []);
  assert.deepEqual(page.toasts(), ['Nothing to copy: the answer has nothing at "job"']);
  assert.equal(page.toastLines()[0].className, "toast error");
  assert.equal(page.asked("GET", "/api/state").length, 2);
  page.answers["POST /api/jobs/next"] = { body: { ok: true, job: { id: "j-9", tries: 2 } } };
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.copied, ['{"id":"j-9","tries":2}']);
  assert.equal(page.toasts().at(-1), "Copied");
});

test("a second press on the same path while the first is on its way sends nothing, and the state is loaded once after it", async () => {
  const page = await opened(CANCEL);
  let release: () => void = () => {};
  page.answers["POST /api/jobs/j-7/cancel"] = { wait: new Promise<void>((done) => (release = done)) };
  const button = page.inCard("one", "[data-post]");
  await page.click(button);
  await page.click(button);
  assert.equal(page.asked("POST").length, 1);
  release();
  await page.settle();
  assert.deepEqual([page.asked("POST").length, page.asked("GET", "/api/state").length], [1, 2]);
});

test("a data-body that is not JSON sends nothing and says so; a path that is not of this page sends nothing, and the token stays", async () => {
  const page = await opened('<button data-post="/api/thing" data-body="{not json}">Go</button>');
  await page.click(page.inCard("one", "[data-post]"));
  assert.match(String(page.toasts()[0]), /^the data-body of "\/api\/thing" is not JSON: /);
  assert.deepEqual(page.calls.length, 1);
  for (const path of ["https://other.example/api/thing", "//other.example/api/thing", "api/thing"]) {
    page.state = { cards: [{ id: "one", title: "One", order: 1, html: `<button data-post="${path}">Go</button>` }] };
    await page.shell.load();
    await page.click(page.inCard("one", "[data-post]"));
    assert.equal(page.toasts().at(-1), `"${path}" is not a path of this page: nothing was sent`);
  }
  assert.deepEqual(page.asked("POST"), []);
});

test("a 403 about the token says that the server gives a new one at every start; any other refusal is said as it came", async () => {
  const page = await opened(CANCEL);
  page.answers["POST /api/jobs/j-7/cancel"] = { status: 403, body: { ok: false, error: "a POST needs the token in the X-Page-Token header" } };
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.toasts(), ["a POST needs the token in the X-Page-Token header. Reload the page: the server gives a new token at every start"]);
  page.answers["POST /api/jobs/j-7/cancel"] = { status: 403, body: { ok: false, error: "the writer role does not manage the editor role" } };
  await page.click(page.inCard("one", "[data-post]"));
  assert.equal(page.toasts().at(-1), "the writer role does not manage the editor role");
});

test("the same line is not said twice in a row", async () => {
  const page = await opened(CANCEL);
  page.answers["POST /api/jobs/j-7/cancel"] = { status: 409, body: { ok: false, error: "j-7 is queued, not leased" } };
  await page.click(page.inCard("one", "[data-post]"));
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(page.toasts(), ["j-7 is queued, not leased"]);
});

test("a form without data-post is left to the browser: nothing is sent for it", async () => {
  const page = await opened("<form><input name='q' value=''><button>Search</button></form>");
  const event = await page.submit(page.inCard("one", "form"));
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(page.calls.length, 1);
});
