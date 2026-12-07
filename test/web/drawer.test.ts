import assert from "node:assert/strict";
import { test } from "node:test";
import { Page } from "./helpers/page.ts";

const JOB = "/api/drawer/job/j-7";
const RUN = "/api/drawer/run/r-3";
const BOARD = `<ul class="jobs"><li class="job"><button data-drawer="${JOB}">j-7</button></li><li class="job"><a data-drawer="${RUN}">r-3</a></li></ul>`;
const item = (id: string, html: string, title = `${id}: Fix the weekly report`): object => ({ kind: "job", id, title, html });
const bodyWrites = (page: Page): string[] => page.document.writes.filter((one) => one.element === page.byId("drawer-body")).map((one) => one.html);
/** Whether the drawer is hidden, its title, and how many nodes its body holds. */
const drawer = (page: Page): unknown[] => [page.byId("drawer").hidden, page.byId("drawer-title").textContent, page.byId("drawer-body").childNodes.length];

/** A page that started with the board on it. */
async function opened(): Promise<Page> {
  const page = await Page.open();
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [{ id: "board", title: "Board", order: 1, html: BOARD }] };
  page.answers[`GET ${JOB}`] = { body: item("j-7", "<p>leased by the page</p>") };
  page.answers[`GET ${RUN}`] = { body: item("r-3", "<p>at its gate</p>") };
  await page.start();
  return page;
}

test("13: [data-drawer] sends the GET and fills the drawer; [data-close] empties and hides it", async () => {
  const page = await opened();
  assert.equal(page.byId("drawer").hidden, true);
  await page.click(page.inCard("board", `[data-drawer="${JOB}"]`));
  assert.deepEqual(page.asked("GET", JOB), [{ path: JOB, method: "GET", headers: { Accept: "application/json" }, body: null }]);
  assert.deepEqual(drawer(page), [false, "j-7: Fix the weekly report", 1]);
  assert.deepEqual(bodyWrites(page), ["<p>leased by the page</p>"]);
  await page.click(page.byId("drawer-close"));
  assert.deepEqual(drawer(page), [true, "", 0]);
  assert.equal(page.asked("POST").length, 0);
  assert.equal(page.calls.length, 2);
});

test("the drawer shows the title and the html of the server: a title that holds markup goes in as text", async () => {
  const page = await opened();
  page.answers[`GET ${RUN}`] = { body: item("r-3", "<p>at its gate</p>", "<b>r-3</b> & more") };
  await page.click(page.inCard("board", "a"));
  assert.equal(page.byId("drawer-title").textContent, "<b>r-3</b> & more");
  assert.equal(page.byId("drawer-title").children.length, 0);
  assert.deepEqual(bodyWrites(page), ["<p>at its gate</p>"]);
  // While it is open the drawer is not asked for again until something changes, and content that did not change is not rewritten.
  await page.click(page.byId("drawer-title"));
  assert.equal(page.asked("GET", RUN).length, 1);
  await page.shell.load();
  assert.equal(page.asked("GET", RUN).length, 2);
  assert.equal(page.rewrites(page.byId("drawer-body")), 1);
});

test("a change reloads the open drawer with the state; a closed drawer is never asked for", async () => {
  const page = await opened();
  page.stream().hello();
  await page.advance(100);
  await page.click(page.inCard("board", "button"));
  assert.deepEqual(drawer(page), [false, "j-7: Fix the weekly report", 1]);
  page.answers[`GET ${JOB}`] = { body: item("j-7", "<p>done</p>", "j-7: Fix the weekly report, done") };
  page.stream().change();
  await page.advance(100);
  assert.deepEqual([page.asked("GET", JOB).length, page.asked("GET", "/api/state").length], [2, 3]);
  assert.deepEqual(drawer(page), [false, "j-7: Fix the weekly report, done", 1]);
  await page.click(page.byId("drawer-close"));
  page.stream().change();
  await page.advance(100);
  assert.deepEqual([page.asked("GET", JOB).length, page.asked("GET", "/api/state").length], [2, 4]);
  assert.equal(page.byId("drawer").hidden, true);
  // Every GET the page made, in order: the state, the open drawer, and never a closed one.
  assert.deepEqual(page.asked("GET").map((one) => one.path), ["/api/state", "/api/state", JOB, "/api/state", JOB, "/api/state"]);
});

test("an answer that comes after a newer ask is dropped: the drawer shows what was asked last", async () => {
  const page = await opened();
  let release: () => void = () => {};
  page.answers[`GET ${JOB}`] = { wait: new Promise<void>((done) => (release = done)) };
  await page.click(page.inCard("board", "button"));
  assert.deepEqual(drawer(page), [true, "", 0]);
  await page.click(page.inCard("board", "a"));
  assert.deepEqual(drawer(page), [false, "r-3: Fix the weekly report", 1]);
  release();
  await page.settle();
  assert.deepEqual(drawer(page), [false, "r-3: Fix the weekly report", 1]);
  assert.deepEqual(bodyWrites(page), ["<p>at its gate</p>"]);
});

test("a drawer closed while its answer is on its way stays closed: the answer is dropped", async () => {
  const page = await opened();
  let release: () => void = () => {};
  page.answers[`GET ${JOB}`] = { wait: new Promise<void>((done) => (release = done)) };
  await page.click(page.inCard("board", "button"));
  await page.click(page.byId("drawer-close"));
  release();
  await page.settle();
  assert.deepEqual(drawer(page), [true, "", 0]);
  assert.deepEqual(page.toasts(), []);
});

test("a drawer nobody has: its error is said in a toast, and the drawer is not opened", async () => {
  const page = await opened();
  page.answers[`GET ${JOB}`] = { status: 404, body: { ok: false, error: "no job j-7" } };
  await page.click(page.inCard("board", "button"));
  assert.deepEqual(page.toasts(), ["no job j-7"]);
  assert.deepEqual(drawer(page), [true, "", 0]);
  page.answers[`GET ${RUN}`] = { reject: new TypeError("fetch failed") };
  await page.click(page.inCard("board", "a"));
  assert.equal(page.toasts().at(-1), "the server cannot be reached: fetch failed");
  assert.equal(page.byId("drawer").hidden, true);
});

test("what the drawer posts reloads the drawer with the state", async () => {
  const page = await opened();
  page.answers[`GET ${JOB}`] = { body: item("j-7", '<button data-post="/api/jobs/j-7/retry" data-body="{}" data-toast="Queued again">Retry</button>') };
  await page.click(page.inCard("board", "button"));
  await page.click(page.byId("drawer-body").querySelector("[data-post]"));
  assert.deepEqual(page.asked("POST").map((one) => one.path), ["/api/jobs/j-7/retry"]);
  assert.deepEqual(page.toasts(), ["Queued again"]);
  assert.equal(page.asked("GET", JOB).length, 2);
  assert.equal(page.byId("drawer").hidden, false);
});

test("a drawer path that is not of this page is not asked for", async () => {
  const page = await opened();
  page.state = { cards: [{ id: "board", title: "Board", order: 1, html: '<button data-drawer="https://other.example/x">Elsewhere</button>' }] };
  await page.shell.load();
  await page.click(page.inCard("board", "button"));
  assert.equal(page.toasts().at(-1), '"https://other.example/x" is not a path of this page: nothing was asked');
  assert.equal(page.calls.length, 2);
  assert.deepEqual(drawer(page), [true, "", 0]);
});
