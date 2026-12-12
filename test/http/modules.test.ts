// What a module adds through the server (§6.15): a route under /api/, a slice and a card. The
// server checks a module's POST as any other, answers its Refusal with its status, and refuses
// before anything listens what it cannot serve.
import assert from "node:assert/strict";
import { request as send } from "node:http";
import { test } from "node:test";
import { ConfigError, Refusal } from "../../src/core/index.ts";
import { createHttp } from "../../src/http/index.ts";
import type { DrawerCard, Html, HttpOptions, MainCard, Route, StateSlice } from "../../src/http/index.ts";
import type { Health } from "../../src/health/index.ts";
import { json, request } from "../core/helpers/request.ts";
import type { Answer } from "../core/helpers/request.ts";
import { until } from "../core/helpers/world.ts";
import { answer, failure, refused, rig } from "./helpers/rig.ts";

/** A drawer card that loads a job of its own and is fine. */
const DRAWER: DrawerCard = { slot: "drawer", kind: "job", load: () => ({ id: "j-1" }), title: () => "A job", render: () => "<p>A job</p>" as Html };

test("15. a module's route: its GET answers without the token, its POST needs it, its Refusal gives its status, and a path that is not under /api/ is refused at createHttp", async (t) => {
  const bodies: unknown[] = [];
  const handle = (): unknown => undefined;
  const routes: Route[] = [
    { method: "GET", path: "/api/desk", handle: ({ ctx, query }) => ({ of: query.get("of") ?? "all", root: ctx.root }) },
    { method: "POST", path: "/api/desk", handle: ({ body }) => (bodies.push(body), { got: body }) },
    { method: "GET", path: "/api/desk/busy", handle: () => { throw new Refusal(409, "the desk is busy"); } },
    { method: "POST", path: "/api/desk/config", handle: () => { throw new ConfigError("the desk has no file"); } },
    { method: "GET", path: "/api/desk/nothing", handle },
    { method: "GET", path: "/api/desk/list", handle: () => ["one", "two"] },
    // A route is a method and a path: the kernel has `POST /api/todos`, and no GET there, so a module may read one.
    { method: "GET", path: "/api/todos", handle: () => ({ read: "by a module" }) },
  ];
  const r = await rig(t, { http: { routes } });
  // GET: no token, and what the route reads of the query and of the context.
  assert.deepEqual(answer(await r.get("/api/desk?of=mine")), { ok: true, of: "mine", root: r.ctx.root });
  assert.deepEqual(answer(await r.get("/api/desk")), { ok: true, of: "all", root: r.ctx.root });
  assert.deepEqual(answer(await r.get("/api/todos")), { ok: true, read: "by a module" });
  // POST: the token, as for any other.
  assert.deepEqual(failure(await r.post("/api/desk", { a: 1 }, null)), { ok: false, error: `a POST needs the token in the ${r.ctx.company.tokenHeader} header` });
  assert.deepEqual(answer(await r.post("/api/desk", { a: 1 })), { ok: true, got: { a: 1 } });
  // An empty body is `{}`, and one that is not a JSON object is refused before the route is asked.
  assert.deepEqual(answer(await r.post("/api/desk")), { ok: true, got: {} });
  assert.equal((await r.post("/api/desk", "[1]")).status, 400);
  assert.deepEqual(bodies, [{ a: 1 }, {}]);
  // Its Refusal gives its status; a ConfigError is 400.
  const busy = await r.get("/api/desk/busy");
  assert.equal(busy.status, 409);
  assert.deepEqual(failure(busy), { ok: false, error: "the desk is busy" });
  const config = await r.post("/api/desk/config", {});
  assert.equal(config.status, 400);
  assert.deepEqual(failure(config), { ok: false, error: "the desk has no file" });
  // What a route returns is spread beside `ok`: undefined is `ok` alone, and a value that is not an object comes under `value`.
  assert.deepEqual(json(await r.get("/api/desk/nothing")), { ok: true });
  assert.deepEqual(json(await r.get("/api/desk/list")), { ok: true, value: ["one", "two"] });
  // A path no route has is no route.
  assert.deepEqual(failure(await r.get("/api/desk/elsewhere")), { ok: false, error: "no route: GET /api/desk/elsewhere" });
  // A module's POST wakes the engine as a row of the kernel does; its GET does not. And the kernel's POST is still the kernel's.
  assert.equal((await r.post("/api/todos", { title: "Still the kernel's" })).status, 200);
  assert.equal(r.wakes(), 3);

  // A path that is not an exact one under /api/ is refused at createHttp, and nothing listens: the rig's server goes on answering.
  for (const path of ["/desk", "/media/desk", "/api", "/", "/api/../desk", "/api/desk/{id}"]) {
    const error = await refused(r, { routes: [{ method: "GET", path, handle }] }, path);
    assert.ok(error instanceof ConfigError && error.message.startsWith(`a module's route 1: "${path}" is not an exact path under /api/`), `${path}: ${String(error)}`);
  }
  assert.equal((await r.get("/api/health")).status, 200);
});

test("16. POST /api/stop answers { ok: true }, then calls actions.stop; a body with a field is refused and stops nothing", async (t) => {
  const r = await rig(t);
  assert.equal((await r.post("/api/stop", { later: true })).status, 400);
  assert.equal(r.stops(), 0);
  assert.deepEqual(json(await r.post("/api/stop", {})), { ok: true });
  await until(() => r.stops() === 1, "the stop is called once the answer went out");
  assert.equal(r.wakes(), 0, "the stop changes nothing in the ledger");
  // Stopping is the composition root's: the server answers until the root closes it.
  assert.equal((await r.get("/api/health")).status, 200);

  // The answer does not wait for the stop: one that never ends has its answer all the same.
  const hanging = await createHttp(r.ctx, r.bare({ actions: { wake: () => undefined, stop: () => new Promise<void>(() => undefined) } }));
  r.owns(() => hanging.close());
  assert.deepEqual(json(await request(hanging.port, "POST", "/api/stop", { token: hanging.token, body: {} })), { ok: true });

  // One that fails is said on stderr, and the answer made before it stays ok.
  const said = r.said().length;
  const failing = await createHttp(r.ctx, r.bare({ actions: { wake: () => undefined, stop: () => { throw new Error("the engine would not stop"); } } }));
  r.owns(() => failing.close());
  assert.deepEqual(json(await request(failing.port, "POST", "/api/stop", { token: failing.token, body: {} })), { ok: true });
  assert.deepEqual(r.said().slice(said), ["http: the server could not be stopped: the engine would not stop"]);
});

test("17. a successful POST calls actions.wake() once; a refused one does not", async (t) => {
  const r = await rig(t);
  assert.equal((await r.post("/api/todos", { title: "One" })).status, 200);
  assert.equal(r.wakes(), 1);
  // Refused at the gate, by the body, and by the function the row calls: none wakes.
  await r.post("/api/todos", { title: "Two" }, null);
  await r.post("/api/todos", { title: 4 });
  await r.post("/api/jobs/j-99/cancel", {});
  await r.post("/api/nothing", {});
  await r.post("/api/stop", { later: true });
  assert.equal(r.wakes(), 1);
  // A POST that answers `none` is a success: a visit was noted, and the engine looks.
  assert.equal((await r.post("/api/jobs/next", { as: "ann" })).status, 200);
  assert.equal(r.wakes(), 2);

  // A wake that fails is said on stderr, and the answer made before it stays ok.
  const said = r.said().length;
  const broken = await createHttp(r.ctx, r.bare({ actions: { wake: () => { throw new Error("the engine is gone"); }, stop: () => undefined } }));
  r.owns(() => broken.close());
  const made = await request(broken.port, "POST", "/api/todos", { token: broken.token, body: { title: "Three" } });
  assert.equal(made.status, 200);
  assert.equal((json(made) as { ok: true }).ok, true);
  assert.deepEqual(r.said().slice(said), ["http: the engine could not be woken: the engine is gone"]);
});

test("19. a card whose id is twice, and a slice whose id is a kernel key or twice: refused at createHttp, with a message that names it", async (t) => {
  const r = await rig(t);
  const card = (id: string): MainCard => ({ slot: "main", id, title: id, order: 1, render: () => "" as Html });
  const drawer = (kind: string): DrawerCard => ({ slot: "drawer", kind, load: () => undefined, title: () => "", render: () => "" as Html });
  const slice = (id: string): StateSlice => ({ id, read: () => null });
  const cases: [string, Partial<HttpOptions>, RegExp][] = [
    ["a card twice", { cards: [card("board"), card("board")] }, /^the card "board" is registered twice$/],
    ["a card id of another shape", { cards: [card("Board")] }, /^a card id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "Board"\)$/],
    ["a slice under a key of the kernel", { slices: [slice("jobs")] }, /^the slice "jobs" takes a key of the kernel: the keys now, app, company, settings, health, jobs, runs, roles, timers, transport, transports, workers, events and cards are the kernel's$/],
    ["a slice under the last key of the kernel", { slices: [slice("cards")] }, /^the slice "cards" takes a key of the kernel/],
    ["a slice under the answer's own field", { slices: [slice("ok")] }, /^the slice "ok" takes the name of the answer's own field/],
    ["a slice twice", { slices: [slice("one"), slice("one")] }, /^the slice "one" is registered twice$/],
    ["a slice id of another shape", { slices: [slice("1-bad")] }, /^a slice id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "1-bad"\)$/],
    ["a drawer twice", { cards: [drawer("job"), drawer("job")] }, /^the drawer of the kind "job" is registered twice$/],
    ["a drawer that says not what it draws", { cards: [drawer("")] }, /^a drawer card says what it draws, in a kind that is not empty$/],
    ["a card that is neither", { cards: [{ title: "No slot" } as unknown as MainCard] }, /^a card id must match .* \(got undefined\)$/],
  ];
  for (const [what, options, message] of cases) {
    const error = await refused(r, options, what);
    assert.ok(error instanceof ConfigError && message.test(error.message), `${what}: ${String(error)}`);
  }
  // Nothing of a refused server remains: the first goes on answering, and the port of the company is not held.
  assert.equal((await r.get("/api/health")).status, 200);
  assert.equal(r.said().length, 0, "a refusal is named in the error, and not on stderr");
});

test("21. a card that throws: the answer is 500 and the message is on stderr", async (t) => {
  const broken: MainCard = { slot: "main", id: "broken", title: "Broken", order: 1, render: () => { throw new Error("the card of the test broke"); } };
  const r = await rig(t, { http: { cards: [broken] } });
  const said = r.said().length;
  const incoming = await r.get("/api/state");
  assert.equal(incoming.status, 500);
  assert.deepEqual(failure(incoming), { ok: false, error: "the card of the test broke" });
  // On stderr, with what was asked and where it broke.
  assert.equal(r.said().length, said + 1);
  assert.match(r.said()[said], /^http: GET \/api\/state: Error: the card of the test broke\n\s+at /);
  // The server goes on: a row that reads nothing of the card still answers.
  assert.equal((await r.get("/api/health")).status, 200);
  assert.equal((await r.get("/api/state")).status, 500, "until the module is fixed");
});

test("a slice that throws, and a drawer whose render throws: 500, and the message on stderr", async (t) => {
  // The slice breaks every document, the drawer's with it: what a drawer is given is read before its item is drawn.
  const sliced = await rig(t, { http: { slices: [{ id: "boom", read: () => { throw new Error("the slice of the test broke"); } }], cards: [DRAWER] } });
  for (const path of ["/api/state", "/api/drawer/job/j-1"]) {
    const incoming = await sliced.get(path);
    assert.equal(incoming.status, 500, path);
    assert.deepEqual(failure(incoming), { ok: false, error: "the slice of the test broke" }, path);
  }
  assert.deepEqual(
    sliced.said().map((line) => line.split("\n")[0]),
    ["http: GET /api/state: Error: the slice of the test broke", "http: GET /api/drawer/job/j-1: Error: the slice of the test broke"],
  );

  const drawn = await rig(t, { http: { cards: [{ ...DRAWER, render: () => { throw new Error("the drawer of the test broke"); } }] } });
  const drawer = await drawn.get("/api/drawer/job/j-1");
  assert.equal(drawer.status, 500);
  assert.deepEqual(failure(drawer), { ok: false, error: "the drawer of the test broke" });
  assert.equal(drawn.said()[0].split("\n")[0], "http: GET /api/drawer/job/j-1: Error: the drawer of the test broke");
  assert.equal((await drawn.get("/api/state")).status, 200, "a drawer is no main card: the page itself is fine");
});

test("a view that throws, or throws a value that is not an error: 500, and the value said on stderr as a text", async (t) => {
  const r = await rig(t, { http: { views: { health: (): Health => { throw "the view of the test broke"; } } } });
  const health = await r.get("/api/health");
  assert.equal(health.status, 500);
  assert.deepEqual(failure(health), { ok: false, error: "the view of the test broke" });
  assert.deepEqual(r.said(), ["http: GET /api/health: the view of the test broke"]);
  assert.equal((await r.get("/api/state")).status, 500, "and the state, which carries the health document");
});

test("the line on stderr names the path of its own ask, though another is answered while its body comes", async (t) => {
  const broke = (what: string) => () => { throw new Error(`the ${what} route broke`); };
  const r = await rig(t, {
    http: {
      routes: [
        { method: "POST", path: "/api/desk/slow", handle: broke("slow") },
        { method: "POST", path: "/api/desk/fast", handle: broke("fast") },
      ],
    },
  });
  /** A POST whose body comes in two parts, the second after a pause: the route is asked only once the body is whole. */
  const slowPost = (): Promise<Answer> => {
    const body = '{"a": 1}';
    const first = body.slice(0, 5);
    const rest = body.slice(5);
    return new Promise((resolve, reject) => {
      const outgoing = send(
        { host: "127.0.0.1", port: r.handle.port, method: "POST", path: "/api/desk/slow", headers: { [r.ctx.company.tokenHeader]: r.handle.token, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) } },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
          incoming.on("end", () => {
            const bytes = Buffer.concat(chunks);
            resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, text: bytes.toString("utf8"), bytes });
          });
        },
      );
      outgoing.on("error", reject);
      outgoing.write(first);
      setTimeout(() => outgoing.end(rest), 200);
    });
  };
  const [slow, fast] = await Promise.all([slowPost(), r.post("/api/desk/fast", {})]);
  assert.deepEqual([slow.status, fast.status], [500, 500]);
  assert.deepEqual([failure(slow).error, failure(fast).error], ["the slow route broke", "the fast route broke"]);
  // The fast one is answered while the slow one waits for its body: each line still names the ask that broke.
  assert.deepEqual(
    r.said().map((line) => line.split("\n")[0]).sort(),
    ["http: POST /api/desk/fast: Error: the fast route broke", "http: POST /api/desk/slow: Error: the slow route broke"],
  );
});
