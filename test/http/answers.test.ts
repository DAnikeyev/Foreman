// What the server answers a request it cannot serve (§6.16, §6.17): a body that is too large or not
// a JSON object, a route that is not, every kind of failure, and a request that is no HTTP at all:
// one JSON object, with the status of the refusal, and the server's own faults on stderr.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";
import { ConfigError, Refusal } from "../../src/core/index.ts";
import { execute } from "../../src/core/index.ts";
import { createHttp } from "../../src/http/index.ts";
import type { Route } from "../../src/http/index.ts";
import { request } from "../core/helpers/request.ts";
import { failure, refused, rig } from "./helpers/rig.ts";
import { task } from "./helpers/rows.ts";

/** A handler that throws what it is given, as a module's route does when it refuses or when it fails. */
function raising(error: unknown): () => never {
  return () => {
    throw error;
  };
}

/** Writes `parts` to the server's socket and collects what comes back until the socket goes. With `leaving`, the client ends its side at once, as one does that goes before its request is whole. */
function raw(port: number, parts: string[], leaving = false): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      for (const part of parts) socket.write(part);
      if (leaving) socket.end();
    });
    let text = "";
    socket.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
    const done = (): void => resolve(text);
    // A server that says nothing has closed or stalled the socket: that is read as an empty answer.
    socket.setTimeout(3000, () => {
      socket.destroy();
      done();
    });
    socket.on("end", done);
    socket.on("close", done);
    socket.on("error", done);
  });
}

/** The status, the headers and the body of what came back on a socket. */
function read(text: string): { status: number; headers: Record<string, string>; body: string } {
  const cut = text.indexOf("\r\n\r\n");
  const [status, ...lines] = text.slice(0, cut).split("\r\n");
  const headers = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
  return { status: Number(status.split(" ")[1]), headers, body: text.slice(cut + 4) };
}

const NOT_JSON = "the body is not valid JSON";
const NOT_OBJECT = "the body must be a JSON object";
/** The policy every answer carries (§6.17). */
const CSP = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

test("6. a body over limits.bodyBytes: 413; text that is not JSON, and JSON that is not an object: 400", async (t) => {
  const r = await rig(t, { world: { company: { limits: { bodyBytes: 1024 } } } });
  assert.equal(r.ctx.company.limits.bodyBytes, 1024);
  // `{"title":""}` is 12 bytes: 1012 characters make a body of exactly 1024.
  assert.equal(Buffer.byteLength(JSON.stringify({ title: "x".repeat(1012) })), 1024);
  assert.equal((await r.post("/api/todos", JSON.stringify({ title: "x".repeat(1012) }))).status, 200, "a body of exactly the limit is answered");
  // One byte over; a body many times over; and one that does not fit in any socket buffer.
  for (const size of [1025, 70 * 1024, 300 * 1024, 2 * 1024 * 1024]) {
    const refused = await r.post("/api/todos", JSON.stringify({ title: "x".repeat(size - 12) }));
    assert.equal(refused.status, 413, `a body of ${size} bytes`);
    assert.deepEqual(failure(refused), { ok: false, error: "the body is too large" });
  }
  assert.equal(r.queue.list().length, 1, "nothing of what was refused is kept");
  assert.equal(r.wakes(), 1);

  for (const text of ["{not json", "{'a': 1}", '{"a":}', "undefined", '{"a": 1,}']) {
    const refused = await r.post("/api/todos", text);
    assert.equal(refused.status, 400, text);
    assert.deepEqual(failure(refused), { ok: false, error: NOT_JSON });
  }
  for (const text of ["[1, 2]", '"text"', "null", "42", "true", '"{"']) {
    const refused = await r.post("/api/todos", text);
    assert.equal(refused.status, 400, text);
    assert.deepEqual(failure(refused), { ok: false, error: NOT_OBJECT });
  }
  assert.equal(r.wakes(), 1, "a refused body wakes nobody");

  // Empty is `{}`, with nothing or with blanks; the route then says what it needs.
  for (const text of ["", "  \n "]) {
    const missing = await r.post("/api/todos", text);
    assert.equal(missing.status, 400, JSON.stringify(text));
    assert.equal(failure(missing).error, "POST /api/todos: title must be text (got undefined)");
  }
  const job = task(r, "To cancel");
  assert.equal((await r.post(`/api/jobs/${job.id}/cancel`)).status, 200, "no body at all is `{}`");
  assert.equal(r.queue.get(job.id)?.status, "cancelled");

  // A field nobody reads is refused, and one of the wrong shape too, each naming what to give.
  const refused: [unknown, string][] = [
    [{ title: "A to-do", note2: "x" }, 'POST /api/todos: unknown field "note2": the fields are title, note'],
    [{ title: 5 }, "POST /api/todos: title must be text (got 5)"],
    [{ title: "A to-do", note: null }, "POST /api/todos: note must be text (got null)"],
    [{ title: "A to-do", note: 7 }, "POST /api/todos: note must be text (got 7)"],
  ];
  for (const [sent, error] of refused) {
    const wrong = await r.post("/api/todos", sent);
    assert.equal(wrong.status, 400, JSON.stringify(sent));
    assert.deepEqual(failure(wrong), { ok: false, error });
  }
  assert.equal(r.said().length, 0, "a refusal is not the server's own fault, and is not written to stderr");
});

test("7. an unknown route: 404 with { ok: false, error }", async (t) => {
  const r = await rig(t);
  const unknown: [string, string][] = [
    ["GET", "/api/nothing"],
    ["GET", "/api/jobs/j-1/nothing"],
    ["GET", "/api/state/"],
    ["GET", "/api//state"],
    ["GET", "/api"],
    ["GET", "/api/"],
    ["GET", "/nowhere"],
    ["GET", "/api/tasks"],
    ["GET", "/api/stop"],
    ["GET", "/api/settings/queue"],
    ["POST", "/api/nothing"],
    ["POST", "/"],
    ["POST", "/api/state"],
    ["POST", "/api/stream"],
    ["POST", "/api/roles"],
  ];
  for (const [method, path] of unknown) {
    const missing = method === "GET" ? await r.get(path) : await r.post(path, {});
    assert.equal(missing.status, 404, `${method} ${path}`);
    assert.deepEqual(failure(missing), { ok: false, error: `no route: ${method} ${path}` });
  }
  // A path that cannot be decoded is refused before any route is looked for.
  const broken = await r.get("/api/%zz");
  assert.equal(broken.status, 400);
  assert.equal(failure(broken).error, "the path cannot be decoded: give plain characters, or their UTF-8 encoding in percents");
  assert.equal(r.wakes(), 0);
});

test("8. a Refusal gives its status; a ConfigError gives 400; another error gives 500 and is written to stderr", async (t) => {
  const r = await rig(t, {
    http: {
      views: {
        health: (): never => {
          throw new Error("health cannot be read");
        },
      },
      routes: [
        ...([400, 403, 404, 409] as const).map((status): Route => ({ method: "GET", path: `/api/throw/refused-${status}`, handle: raising(new Refusal(status, `a refusal of ${status}`)) })),
        { method: "GET", path: "/api/throw/config", handle: raising(new ConfigError('company/config/roles.json: roles[0].id: unknown field "x" (got 1)')) },
        { method: "GET", path: "/api/throw/error", handle: raising(new Error("the disk is on fire")) },
        { method: "GET", path: "/api/throw/bare", handle: raising("a bare string") },
        {
          method: "GET",
          path: "/api/throw/later",
          handle: async (): Promise<never> => {
            throw new Error("it broke later");
          },
        },
        { method: "POST", path: "/api/throw/config", handle: raising(new ConfigError("company/config/pipeline.json: pipelines[0]: id is needed")) },
      ],
    },
  });
  for (const status of [400, 403, 404, 409] as const) {
    const refused = await r.get(`/api/throw/refused-${status}`);
    assert.equal(refused.status, status);
    assert.deepEqual(failure(refused), { ok: false, error: `a refusal of ${status}` });
  }
  const config = await r.get("/api/throw/config");
  assert.equal(config.status, 400);
  assert.deepEqual(failure(config), { ok: false, error: 'company/config/roles.json: roles[0].id: unknown field "x" (got 1)' });
  const posted = await r.post("/api/throw/config", {});
  assert.equal(posted.status, 400);
  assert.match(failure(posted).error, /pipelines\[0\]: id is needed/);
  assert.equal(r.wakes(), 0, "a POST that failed changed nothing, and wakes nobody");

  for (const [path, message] of [
    ["/api/throw/error", "the disk is on fire"],
    ["/api/throw/bare", "a bare string"],
    ["/api/throw/later", "it broke later"],
    ["/api/health", "health cannot be read"],
  ]) {
    const broke = await r.get(path);
    assert.equal(broke.status, 500, path);
    assert.deepEqual(failure(broke), { ok: false, error: message });
    assert.equal(r.said().some((line) => line.startsWith(`http: GET ${path}: `) && line.includes(message)), true, `${message} is on stderr, with the request that made it`);
  }
  assert.equal(r.said().length, 4, "a refusal and a wrong config are not the server's own fault: nothing is written for them");

  // The kernel's own rows: a job nobody has is 404, and a stored setting that is wrong is 400.
  const missing = await r.get("/api/jobs/j-99");
  assert.equal(missing.status, 404);
  assert.deepEqual(failure(missing), { ok: false, error: "no job j-99" });
  execute(r.ctx.ledger, "INSERT INTO settings (key, value, updatedAt) VALUES ('queue', '{\"attempts\":0}', '1970-01-01T00:00:00.000Z')");
  const stored = await r.get("/api/settings");
  assert.equal(stored.status, 400);
  assert.match(failure(stored).error, /the stored setting queue\.attempts: must be a whole number from 1 to 20 \(got 0\)/);
  assert.equal(r.said().length, 4);
});

test("a wrong option is refused before anything listens, and the first server goes on answering", async (t) => {
  const r = await rig(t);
  for (const [options, message] of [
    [{ token: "" }, /a token must be made of visible characters only/],
    [{ token: "with a blank" }, /a token must be made of visible characters only/],
    [{ port: -1 }, /port must be a whole number from 0 to 65535 \(got -1\)/],
    [{ port: 70_000 }, /port must be a whole number from 0 to 65535 \(got 70000\)/],
  ] as const) {
    const error = await refused(r, options, JSON.stringify(options));
    assert.ok(error instanceof ConfigError && message.test(error.message), `${JSON.stringify(options)}: ${String(error)}`);
  }
  assert.equal((await r.get("/api/health")).status, 200);
});

test("the token is new at every start: two servers on one ledger do not share it", async (t) => {
  const r = await rig(t);
  const second = await createHttp(r.ctx, r.bare());
  r.owns(() => second.close());
  assert.notEqual(second.token, r.handle.token);
  assert.match(second.token, /^[0-9a-f]{48}$/);
  const mine = await request(second.port, "POST", "/api/todos", { token: r.handle.token, body: { title: "With the other server's token" } });
  assert.equal(mine.status, 403, "the token of one server opens nothing on another");
});

test("the routes of the modules are read before anything listens: a path that is not an exact one under /api/ is refused, and one a kernel route uses", async (t) => {
  const r = await rig(t);
  const handle = (): unknown => undefined;
  const one: Route = { method: "GET", path: "/api/desk", handle };
  // A route that is wrong in a way its type forbids: cast, because a module's file is not read by the typecheck.
  const wrong = (route: unknown): Route => route as unknown as Route;
  const notExact = /^a module's route 1: .* is not an exact path under \/api\//;
  const cases: [Route[], RegExp][] = [
    [[wrong({ method: "GET", path: "/desk", handle })], notExact],
    [[wrong({ method: "POST", path: "api/desk", handle })], notExact],
    [[wrong({ method: "GET", path: "/api", handle })], notExact],
    [[wrong({ method: "GET", path: "/" })], notExact],
    // Written in a way no request names: a query, a fragment, a percent, an empty part, a placeholder.
    [[wrong({ method: "GET", path: "/api/desk?of=all", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/desk#all", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/desk/", handle })], notExact],
    [[wrong({ method: "GET", path: "/api//desk", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/d%65sk", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/desk/{id}", handle })], notExact],
    [[wrong({ method: "GET", path: 7 })], notExact],
    // And the way up or here, which a browser never sends and a module has no need of.
    [[wrong({ method: "GET", path: "/api/../desk", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/./desk", handle })], notExact],
    [[wrong({ method: "GET", path: "/api/desk/..", handle })], notExact],
    [[{ method: "GET", path: "/api/state", handle }], /^the route GET \/api\/state is taken by the kernel's \/api\/state/],
    [[{ method: "GET", path: "/api/jobs/next", handle }], /the route GET \/api\/jobs\/next is taken by the kernel's \/api\/jobs\/\{id\}/],
    [[wrong({ method: "POST", path: "/api/jobs/x/done", handle })], /^the route POST \/api\/jobs\/x\/done is taken by the kernel's \/api\/jobs\/\{id\}\/done/],
    [[wrong({ method: "PUT", path: "/api/desk", handle })], /^a module's route 1: method must be "GET" or "POST" \(got "PUT"\)/],
    [[wrong({ method: "GET", path: "/api/desk", handle: undefined })], /GET \/api\/desk has no handle that is a function/],
    [[one, one], /^the route GET \/api\/desk is registered twice/],
    [[one, wrong(null)], /^a module's route 2: must be an object/],
    // A path a kernel row takes by a `{name}` is taken, under the method of that row.
    [[{ method: "GET", path: "/api/timers/desk", handle }], /^the route GET \/api\/timers\/desk is taken by the kernel's \/api\/timers\/\{id\}/],
    [[wrong({ method: "POST", path: "/api/settings/desk", handle })], /^the route POST \/api\/settings\/desk is taken by the kernel's \/api\/settings\/\{section\}/],
  ];
  for (const [routes, message] of cases) {
    const error = await refused(r, { routes }, JSON.stringify(routes));
    assert.ok(error instanceof ConfigError && message.test(error.message), `${JSON.stringify(routes)}: ${String(error)}`);
  }
  assert.equal((await r.get("/api/health")).status, 200);
});

test("a request that is no HTTP at all, or whose headers are too large, is answered with one JSON object and the headers of every answer", async (t) => {
  const r = await rig(t);
  const host = `127.0.0.1:${r.handle.port}`;
  const cases: [string, string[], number, string][] = [
    ["a line that is no HTTP", ["hello there\r\n\r\n"], 400, "the request is not valid HTTP"],
    ["a method that is not", [`FOO@ / HTTP/1.1\r\nHost: ${host}\r\n\r\n`], 400, "the request is not valid HTTP"],
    ["a version that is not", [`GET / HTTP/9.9\r\nHost: ${host}\r\n\r\n`], 400, "the request is not valid HTTP"],
    ["a header too large", [`GET / HTTP/1.1\r\nHost: ${host}\r\nX-Long: ${"a".repeat(20_000)}\r\n\r\n`], 431, "the headers of the request are too large"],
  ];
  for (const [what, parts, status, error] of cases) {
    const answer = read(await raw(r.handle.port, parts));
    assert.equal(answer.status, status, `${what}: ${answer.body}`);
    assert.deepEqual(JSON.parse(answer.body), { ok: false, error }, what);
    assert.equal(answer.headers["content-type"], "application/json; charset=utf-8", what);
    assert.equal(answer.headers["cache-control"], "no-store", what);
    assert.equal(answer.headers["x-content-type-options"], "nosniff", what);
    assert.equal(answer.headers["content-security-policy"], CSP, what);
    assert.equal(answer.headers["content-length"], String(Buffer.byteLength(answer.body)), what);
    assert.equal(answer.headers["access-control-allow-origin"], undefined, what);
  }
  // The token is asked for before any body is read: a POST without it is refused though its body never comes whole.
  const cut = (token: string): string[] => [`POST /api/todos HTTP/1.1\r\nHost: ${host}\r\n${r.ctx.company.tokenHeader}: ${token}\r\nContent-Length: 60\r\nContent-Type: application/json\r\n\r\n{"title":"Cut off`];
  const atTheGate = read(await raw(r.handle.port, cut("not-the-token"), true));
  assert.equal(atTheGate.status, 403);
  // A client that goes before its request is whole, with the token: nothing is said on its socket, and nothing was done.
  assert.equal(await raw(r.handle.port, cut(r.handle.token), true), "");
  assert.equal(r.queue.list().length, 0);
  assert.equal(r.wakes(), 0);
  assert.equal(r.said().length, 0, "a request that cannot be read is not the server's own fault");
  assert.equal((await r.get("/api/health")).status, 200, "and the server goes on");
});
