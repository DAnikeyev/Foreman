import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeStream, Page } from "./helpers/page.ts";

const loads = (page: Page): number => page.asked("GET", "/api/state").length;
/** What the header says of the stream, its class, and what the shell answers. */
const connection = (page: Page): unknown[] => [page.byId("connection").textContent, page.byId("connection").className, page.shell.connected()];

/** A page that started with one card on it, its stream not yet open. */
async function opened(): Promise<Page> {
  const page = await Page.open();
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [{ id: "one", title: "One", order: 1, html: "<p>one</p>" }] };
  await page.start();
  return page;
}

test("the page joins the stream once, at /api/stream, through the EventSource it was given", async () => {
  const before = FakeStream.all.length;
  const page = await opened();
  assert.equal(FakeStream.all.length - before, 1);
  assert.equal(page.stream().url, "/api/stream");
});

test("14: a change message loads once when three come in 100 ms", async () => {
  const page = await opened();
  page.stream().hello();
  await page.advance(100);
  assert.equal(loads(page), 2);
  page.stream().change();
  await page.advance(30);
  page.stream().change();
  await page.advance(30);
  page.stream().change();
  // The changes wait together for the 100 ms: nothing was asked yet.
  assert.equal(loads(page), 2);
  await page.advance(40);
  assert.equal(loads(page), 3);
  await page.advance(5000);
  assert.equal(loads(page), 3);
  assert.deepEqual(page.waits, [100, 100]);
});

test("changes that come apart are a load each, and with no change nothing is asked: the page does not poll", async () => {
  const page = await opened();
  page.stream().hello();
  await page.advance(100);
  page.stream().change();
  await page.advance(100);
  assert.equal(loads(page), 3);
  await page.advance(5000);
  assert.equal(loads(page), 3);
  page.stream().change();
  await page.advance(99);
  assert.equal(loads(page), 3);
  await page.advance(1);
  assert.equal(loads(page), 4);
});

test("15: a stream that is not open shows reconnecting; one that is open shows live", async () => {
  const page = await opened();
  assert.deepEqual(connection(page), ["reconnecting", "reconnecting", false]);
  page.stream().hello();
  await page.settle();
  assert.deepEqual(connection(page), ["live", "live", true]);
  page.stream().drop();
  assert.deepEqual(connection(page), ["reconnecting", "reconnecting", false]);
  // The browser joins again by itself: when the stream is back the page is live again.
  page.stream().hello();
  await page.settle();
  assert.deepEqual(connection(page), ["live", "live", true]);
});

test("at open, and at a return after a break, the state is loaded again: what changed while the stream was down is not missed", async () => {
  const page = await opened();
  assert.equal(loads(page), 1);
  page.stream().hello();
  assert.equal(loads(page), 1);
  await page.advance(100);
  assert.equal(loads(page), 2);
  page.stream().drop();
  page.stream().hello();
  await page.advance(100);
  assert.equal(loads(page), 3);
});

test("the header follows the state: the company and the health change as the state does", async () => {
  const page = await opened();
  page.stream().hello();
  await page.advance(100);
  page.state = { company: { name: "B Works" }, health: { status: "problem" }, cards: [] };
  page.stream().change();
  await page.advance(100);
  assert.equal(page.byId("company").textContent, "B Works");
  assert.deepEqual([page.byId("health").textContent, page.byId("health").className], ["problem", "problem"]);
  assert.equal(page.card("one"), null);
});

test("a load asked for while one runs follows it: two are never on their way at once, and whoever asked waits", async () => {
  const page = await opened();
  let release: () => void = () => {};
  page.answers["GET /api/state"] = { wait: new Promise<void>((done) => (release = done)) };
  const first = page.shell.load();
  const second = page.shell.load();
  await page.settle();
  assert.equal(loads(page), 2);
  release();
  await Promise.all([first, second]);
  assert.equal(loads(page), 3);
  await page.shell.load();
  assert.equal(loads(page), 4);
});

test("a state that cannot be loaded while the stream is open is said in a toast and the page keeps what it had; while the stream is down nothing is said", async () => {
  const page = await opened();
  page.stream().hello();
  await page.advance(100);
  page.answers["GET /api/state"] = { status: 500 };
  page.stream().change();
  await page.advance(100);
  assert.deepEqual(page.toasts(), ["The state could not be loaded: the server answered 500 to /api/state"]);
  assert.equal(page.toastLines()[0].className, "toast error");
  assert.ok(page.card("one"));
  page.stream().drop();
  await page.shell.load();
  await page.shell.load();
  assert.equal(page.toasts().length, 1);
});

test("a start at which the server cannot be reached says nothing: the header says that the stream is down, and the page keeps its skeleton", async () => {
  const page = await Page.open();
  page.answers["GET /api/state"] = { reject: new TypeError("fetch failed") };
  await page.start();
  assert.deepEqual([page.toasts(), page.byId("cards").childNodes.length, connection(page)], [[], 0, ["reconnecting", "reconnecting", false]]);
  // When the server is back, the next change puts the cards on the page.
  delete page.answers["GET /api/state"];
  page.state = { cards: [{ id: "one", title: "One", order: 1, html: "<p>one</p>" }] };
  page.stream().hello();
  await page.advance(100);
  assert.ok(page.card("one"));
});
