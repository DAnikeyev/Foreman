import assert from "node:assert/strict";
import { test } from "node:test";
import { addEvent, eventsAfter, eventsBefore, getEvent, iso, queryOne, recentEvents, tx } from "../../src/core/index.ts";
import { failure } from "./helpers/check.ts";
import { makeWorld } from "./helpers/world.ts";
import type { World } from "./helpers/world.ts";

const put = (world: World, n: number, data?: unknown): number =>
  addEvent(world.ctx.ledger, { at: iso(n), kind: "test.counted", message: `event ${n}`, data });
const messages = (world: World, list: { message: string }[]): string[] => list.map((one) => one.message);

test("14. addEvent returns a growing id; recentEvents(3) gives the newest three, newest first", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => put(world, n)), [1, 2, 3, 4, 5]);
  assert.deepEqual(messages(world, recentEvents(world.ctx.ledger, 3)), ["event 5", "event 4", "event 3"]);
  assert.deepEqual(messages(world, recentEvents(world.ctx.ledger)), ["event 5", "event 4", "event 3", "event 2", "event 1"], "the default gives a page, and all five fit in it");
  assert.deepEqual(getEvent(world.ctx.ledger, 3), {
    id: 3,
    at: "1970-01-01T00:00:00.003Z",
    kind: "test.counted",
    message: "event 3",
    jobId: null,
    runId: null,
    data: null,
  });
});

test("15. eventsBefore(id) skips the newest; limit is honored; eventsAfter(id) gives the newer ones, oldest first", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  for (let n = 1; n <= 5; n += 1) put(world, n);
  const ledger = world.ctx.ledger;
  assert.deepEqual(messages(world, eventsBefore(ledger, 5)), ["event 4", "event 3", "event 2", "event 1"]);
  assert.deepEqual(messages(world, eventsBefore(ledger, 5, 2)), ["event 4", "event 3"]);
  assert.deepEqual(messages(world, eventsBefore(ledger, 1)), [], "nothing is older than the first");
  assert.deepEqual(messages(world, eventsAfter(ledger, 2)), ["event 3", "event 4", "event 5"]);
  assert.deepEqual(messages(world, eventsAfter(ledger, 2, 2)), ["event 3", "event 4"]);
  assert.deepEqual(messages(world, eventsAfter(ledger, 5)), [], "nothing is newer than the newest");
  assert.deepEqual(messages(world, eventsAfter(ledger, 0)), ["event 1", "event 2", "event 3", "event 4", "event 5"], "after 0 is from the start");
});

test("a page is 200 unless given and 500 at the most, and the whole log is read in pages of 500", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  tx(ledger, () => {
    for (let n = 1; n <= 600; n += 1) put(world, n);
  });
  assert.equal(recentEvents(ledger).length, 200, "a page is 200 unless given");
  assert.equal(recentEvents(ledger, 50).length, 50);
  const most = recentEvents(ledger, 1000);
  assert.equal(most.length, 500, "500 at the most");
  assert.equal(most[0].id, 600);
  assert.equal(most[499].id, 101);

  // How the engine reads the log behind it (§6.3): the oldest first, in pages of 500, until a page
  // holds fewer than 500. It asks for no number, and a page is 500 all the same.
  const ids: number[] = [];
  for (let after = 0; ; ) {
    const page = eventsAfter(ledger, after);
    ids.push(...page.map((one) => one.id));
    if (page.length < 500) break;
    after = page[page.length - 1].id;
  }
  assert.deepEqual(ids, Array.from({ length: 600 }, (_, index) => index + 1), "the whole log, to its end");
  assert.equal(eventsBefore(ledger, 1000).length, 200, "and a page of the older ones is 200 when no number is asked for");
  assert.deepEqual(
    eventsBefore(ledger, 1000, 1000).map((one) => one.id),
    Array.from({ length: 500 }, (_, index) => 600 - index),
    "the newest 500, newest first",
  );
  assert.deepEqual(
    eventsBefore(ledger, 101, 1000).map((one) => one.id),
    Array.from({ length: 100 }, (_, index) => 100 - index),
    "the rest of the log, newest first",
  );

  // A limit SQLite would read another way: a negative one as "no limit", one that is not whole as an error.
  assert.deepEqual(recentEvents(ledger, 0), []);
  assert.deepEqual(recentEvents(ledger, -5), []);
  assert.equal(recentEvents(ledger, 2.9).length, 2);
  assert.equal(recentEvents(ledger, Number.NaN).length, 200, "a limit that is no number gives the page");
});

test("16. data comes back as it was written; text that is not JSON comes back null", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const values: unknown[] = [{ job: "j-1", role: "researcher" }, [1, "x", null, true, false], "a text", 5, null, true, { run: "r-1", stage: { n: [1, 2] } }];
  for (const value of values) assert.deepEqual(getEvent(ledger, put(world, 1, value))?.data, value);
  assert.equal(getEvent(ledger, addEvent(ledger, { at: iso(0), kind: "test.plain", message: "no data" }))?.data, null, "no data gives null");
  assert.equal(getEvent(ledger, addEvent(ledger, { at: iso(0), kind: "test.plain", message: "null data", data: null }))?.data, null);

  // Written by hand, as no function of the kernel would.
  const hand = (data: string): number =>
    Number(queryOne(ledger, "INSERT INTO events (at, kind, message, data) VALUES (?, ?, ?, ?) RETURNING id", [iso(0), "test.hand", "written by hand", data])?.id);
  assert.equal(getEvent(ledger, hand("not json"))?.data, null, "text that is not JSON reads as no data");
  assert.equal(getEvent(ledger, hand(""))?.data, null);
  assert.equal(getEvent(ledger, hand("5"))?.data, 5, "JSON of any shape comes back as it was");
  assert.equal(getEvent(ledger, hand('"quoted"'))?.data, "quoted");
});

test("17. an event with no job and no run has null there", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  const plain = getEvent(ledger, addEvent(ledger, { at: iso(0), kind: "app.started", message: "serve started: pid 4242, port 8787" }));
  assert.equal(plain?.jobId, null);
  assert.equal(plain?.runId, null);
  const ofJob = getEvent(ledger, addEvent(ledger, { at: iso(0), kind: "job.leased", message: "j-1 leased by ann (attempt 1)", jobId: "j-1" }));
  assert.equal(ofJob?.jobId, "j-1");
  assert.equal(ofJob?.runId, null);
  const ofRun = getEvent(ledger, addEvent(ledger, { at: iso(0), kind: "run.started", message: "run r-1 started", runId: "r-1", data: { run: "r-1" } }));
  assert.equal(ofRun?.jobId, null);
  assert.equal(ofRun?.runId, "r-1");
  assert.equal(getEvent(ledger, 999), undefined, "an id nobody knows");
});

test("an event is in the transaction of its caller: it is undone with it, and the log is whole after a reopening", async (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const first = put(world, 1);
  assert.throws(() =>
    tx(world.ctx.ledger, () => {
      put(world, 2);
      throw new Error("the change is undone");
    }),
  );
  assert.deepEqual(messages(world, recentEvents(world.ctx.ledger)), ["event 1"], "the event of the undone change is gone with it");
  // The id of an event that was undone was undone with it: the next event takes it.
  assert.equal(put(world, 3), first + 1);
  const other = world.reopen();
  assert.deepEqual(messages(world, recentEvents(other.ledger)), ["event 3", "event 1"], "what one context wrote, another reads");
  assert.equal(put(world, 4), first + 2, "and ids go on from where the log stands");
});

test("an event with no moment, no kind or no message is refused, and so is data JSON cannot keep; nothing is written", (t) => {
  const world = makeWorld();
  t.after(() => world.close());
  const ledger = world.ctx.ledger;
  failure(() => addEvent(ledger, { at: "", kind: "job.done", message: "j-1 done" }), "event.invalid", /needs a moment/);
  failure(() => addEvent(ledger, { at: iso(0), kind: "", message: "j-1 done" }), "event.invalid", /needs a kind/);
  failure(() => addEvent(ledger, { at: iso(0), kind: "job.done", message: "" }), "event.invalid", /needs a message/);
  const ring: Record<string, unknown> = {};
  ring.itself = ring;
  failure(() => addEvent(ledger, { at: iso(0), kind: "job.done", message: "j-1 done", data: ring }), "event.data", /cannot be kept as JSON/);
  failure(() => addEvent(ledger, { at: iso(0), kind: "job.done", message: "j-1 done", data: () => 1 }), "event.data");
  assert.deepEqual(recentEvents(ledger), []);
  failure(() => addEvent(ledger, { at: iso(0), kind: "job.done", message: "j-1 done", data: 1n }), "event.data", /cannot be kept as JSON/);
  assert.deepEqual(recentEvents(ledger), []);
});
