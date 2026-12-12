// The live stream (§6.17): server-sent events that say that something changed, and nothing more. A
// change of this process is told at once; a change of another process is seen by a look at the ledger.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, closeCtx } from "../../src/core/index.ts";
import { createHttp } from "../../src/http/index.ts";
import { sleep, until } from "../core/helpers/world.ts";
import { failure, rig } from "./helpers/rig.ts";
import { stream } from "./helpers/stream.ts";

/** The write of another process: an event, through another connection on the same ledger. */
function wroteElsewhere(r: Awaited<ReturnType<typeof rig>>, message: string): void {
  const other = r.world.reopen();
  addEvent(other.ledger, { at: r.at(), kind: "settings.changed", message });
}

/** Six looks of the rig's server (20 ms a look) and more. */
const LOOKS = 130;

test("12. the stream: hello at once; one change after handle.changed(); one after a write by another context on the same ledger; none in two looks when nothing changed; a : ping after pingMs; close() ends every stream and pages() is 0", async (t) => {
  const r = await rig(t);
  const page = stream(r.handle.port);
  const head = await page.head();
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-type"], "text/event-stream; charset=utf-8");
  // At once, and in the shape the page's `EventSource` reads. The first frame is read as the first frame: a ping
  // may stand right behind it — under a load it comes before this line does — and is another frame.
  await until(() => page.events().length === 1, "hello");
  const hello = `event: hello\ndata: {"now":"${r.at()}"}\n\n`;
  assert.ok(page.text().startsWith(hello), `the stream opens with hello, and it said: ${JSON.stringify(page.text())}`);
  assert.equal(r.handle.pages(), 1);

  // Nothing changed: looks go by and say nothing.
  await sleep(LOOKS);
  assert.equal(page.events().length, 1, "no change when nothing changed");

  // Something changed in this process, and was said twice in one turn: one change, at once.
  r.world.clock.advance(60_000);
  const said = performance.now();
  r.handle.changed();
  r.handle.changed();
  await until(() => page.events().length === 2, "the change of this process");
  assert.ok(performance.now() - said < 1000, "told long before anybody would wait for it");
  assert.deepEqual(page.events()[1], { event: "change", data: { now: r.at() } });
  await sleep(LOOKS);
  assert.equal(page.events().length, 2, "one change for the two calls of one turn");

  // A write of this process on its own connection is not a change of another: the ledger's version does not move for it.
  addEvent(r.ctx.ledger, { at: r.at(), kind: "settings.changed", message: "settings changed: queue" });
  await sleep(LOOKS);
  assert.equal(page.events().length, 2, "the look does not tell it: changed() does, and once");

  // A write by another context on the same ledger: seen at the next look, and told once.
  wroteElsewhere(r, "settings changed: worker");
  await until(() => page.events().length === 3, "the change of another process");
  await sleep(LOOKS);
  assert.equal(page.events().length, 3, "and not a second time for the same write");
  assert.deepEqual(page.events()[2], { event: "change", data: { now: r.at() } });

  // A ping every pingMs: a comment line, which is no event.
  const pings = page.comments().length;
  await until(() => page.comments().length > pings, "a ping");
  assert.equal(page.text().includes(": ping\n\n"), true);

  // Two pages; a page that goes is dropped; a change reaches every page that is there.
  const second = stream(r.handle.port);
  await until(() => second.events().length === 1, "hello to the second page");
  assert.equal(r.handle.pages(), 2);
  second.close();
  await until(() => r.handle.pages() === 1, "the page that went is dropped");
  r.handle.changed();
  await until(() => page.events().length === 4, "a change after a page went");

  // close() ends every stream.
  const third = stream(r.handle.port);
  await until(() => third.events().length === 1, "hello to the third page");
  assert.equal(r.handle.pages(), 2);
  await r.handle.close();
  await page.ended();
  await third.ended();
  assert.equal(r.handle.pages(), 0);
  const late = stream(r.handle.port);
  await late.ended();
  assert.equal(late.text(), "", "nothing answers a page that comes after the close");
  r.handle.changed();
  assert.equal(r.handle.pages(), 0);
});

test("a restart: a new server on the same ledger tells what changes after it started, and not what changed while nothing ran", async (t) => {
  const r = await rig(t);
  const first = stream(r.handle.port);
  await until(() => first.events().length === 1, "hello from the first server");
  await r.handle.close();
  await first.ended();
  assert.equal(r.handle.pages(), 0);

  // A write made while no server ran.
  wroteElsewhere(r, "settings changed while nothing ran");
  const second = await createHttp(r.ctx, r.bare());
  r.owns(() => second.close());
  const page = stream(second.port);
  await until(() => page.events().length === 1, "hello from the new server");
  await sleep(LOOKS);
  assert.equal(page.events().length, 1, "the page loads the state as it is: what changed before is in it");

  // From there on, both roads tell again.
  wroteElsewhere(r, "settings changed: transport");
  await until(() => page.events().length === 2, "a change of another process after the restart");
  second.changed();
  await until(() => page.events().length === 3, "a change of this process after the restart");
  assert.deepEqual(page.events().slice(1).map((one) => one.event), ["change", "change"]);
});

test("an interval that is not one is the default: another process is seen within half a second, and a ping waits fifteen", async (t) => {
  const r = await rig(t, { http: { lookMs: 0, pingMs: -5 } });
  const page = stream(r.handle.port);
  await until(() => page.events().length === 1, "hello");
  wroteElsewhere(r, "settings changed: queue");
  await until(() => page.events().length === 2, "a change within half a second", 3000);
  await sleep(300);
  assert.deepEqual(page.comments(), [], "no ping before fifteen seconds");
});

test("the stream is under the same gate: a POST is no route, and another name is refused before it is opened", async (t) => {
  const r = await rig(t);
  assert.deepEqual(failure(await r.post("/api/stream", {})), { ok: false, error: "no route: POST /api/stream" });
  const refused = await r.get("/api/stream", { Host: "example.test" });
  assert.equal(refused.status, 403);
  assert.deepEqual(failure(refused), { ok: false, error: "the server answers only on its own address" });
  assert.equal(r.handle.pages(), 0);
});

test("a ledger the stream cannot read is said once, and the stream goes on looking", async (t) => {
  const r = await rig(t);
  const page = stream(r.handle.port);
  await until(() => page.events().length === 1, "hello");
  closeCtx(r.ctx);
  await until(() => r.said().length > 0, "the look says what is wrong");
  await sleep(LOOKS);
  const said = r.said().filter((line) => line.startsWith("http: the live stream cannot read the ledger (the ledger "));
  assert.equal(said.length, 1, "said once for as long as it stays wrong, and not at every look");
  assert.equal(page.events().length, 1);
});
