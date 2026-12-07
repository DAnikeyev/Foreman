// The gate every request passes (§6.17): the address the server is on, the name it is asked by,
// the token of a POST, the two methods, and the one GET that must never be a route. Nothing behind
// the gate is reached by a request that fails it.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { ROUTES } from "../../src/http/index.ts";
import { request } from "../core/helpers/request.ts";
import { failure, rig } from "./helpers/rig.ts";
import { task, todo } from "./helpers/rows.ts";

/** Whether nothing answers on `host` at `port`: the connection is refused, fails, or nothing comes. */
function unreachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (refused: boolean): void => {
      socket.destroy();
      resolve(refused);
    };
    socket.setTimeout(1200, () => done(true));
    socket.once("connect", () => done(false));
    socket.once("error", () => done(true));
  });
}

test("1. the server listens on 127.0.0.1 only: its url begins with http://127.0.0.1:, and neither ::1 nor another address of the machine reaches it", async (t) => {
  const r = await rig(t);
  assert.match(r.handle.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(r.handle.port, Number(new URL(r.handle.url).port));
  assert.equal((await r.get("/api/health")).status, 200);
  assert.equal(await unreachable("::1", r.handle.port), true, "::1 on the same port does not reach the server");
  const other = Object.values(networkInterfaces())
    .flat()
    .find((one) => one !== undefined && one.family === "IPv4" && !one.internal);
  if (other !== undefined) assert.equal(await unreachable(other.address, r.handle.port), true, `${other.address} on the same port does not reach the server`);
});

test("2. Host of another name: 403; 127.0.0.1:{port} and localhost:{port} are answered", async (t) => {
  const r = await rig(t);
  const { port } = r.handle;
  const others = [
    `127.0.0.1:${port + 1}`,
    "127.0.0.1",
    "localhost",
    `[::1]:${port}`,
    "example.test",
    `example.test:${port}`,
    `127.0.0.1.example.test:${port}`,
    `localhost.example.test:${port}`,
    `LOCALHOST:${port}`,
    `localhost.:${port}`,
    String(port),
  ];
  for (const host of others) {
    const refused = await r.get("/api/health", { Host: host });
    assert.equal(refused.status, 403, `Host "${host}"`);
    assert.deepEqual(failure(refused), { ok: false, error: "the server answers only on its own address" });
  }
  assert.equal((await r.get("/api/health", { Host: `127.0.0.1:${port}` })).status, 200);
  assert.equal((await r.get("/api/health", { Host: `localhost:${port}` })).status, 200);

  // No Host at all, as HTTP/1.0 asks: refused the same.
  const raw = await new Promise<string>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => socket.write("GET /api/health HTTP/1.0\r\n\r\n"));
    let text = "";
    socket.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
    socket.on("end", () => resolve(text));
    socket.on("error", () => resolve(text));
  });
  assert.match(raw, /^HTTP\/1\.[01] 403/);
  assert.match(raw, /the server answers only on its own address/);

  // Under another name the page is not handed over, and a POST changes nothing.
  const page = await r.get("/", { Host: `example.test:${port}` });
  assert.equal(page.status, 403);
  assert.equal(page.text.includes(r.handle.token), false, "the token is given only to the server's own name");
  const job = todo(r, "A to-do");
  const refused = await r.post(`/api/jobs/${job.id}/cancel`, {}, r.handle.token, { Host: `example.test:${port}` });
  assert.equal(refused.status, 403);
  assert.equal(r.queue.get(job.id)?.status, "open");
  assert.equal(r.wakes(), 0);
});

test("3. a POST without the token, and with a wrong one: 403; with the right one in a header the company named: 200", async (t) => {
  const r = await rig(t);
  const header = r.ctx.company.tokenHeader;
  assert.equal(header, "X-Foreman-Token");
  assert.match(r.handle.token, /^[0-9a-f]{48}$/, "24 random bytes in hex");
  const wrong: [string | null, string][] = [
    [null, "without the header"],
    ["", "an empty header"],
    // Another first character: the token's own begins with `0` one time in sixteen.
    [`${r.handle.token[0] === "0" ? "1" : "0"}${r.handle.token.slice(1)}`, "wrong at its first character"],
    [r.handle.token.slice(0, -1), "one character short"],
    [`${r.handle.token}0`, "one character long"],
    [r.handle.token.toUpperCase(), "the same in another case"],
    [`${r.handle.token}, ${r.handle.token}`, "the right one beside itself"],
  ];
  for (const [token, why] of wrong) {
    const refused = await r.post("/api/todos", { title: "A to-do" }, token);
    assert.equal(refused.status, 403, why);
    assert.deepEqual(failure(refused), { ok: false, error: `a POST needs the token in the ${header} header` });
  }
  assert.equal(r.queue.list().length, 0, "a refused POST opened nothing");
  assert.equal(r.wakes(), 0);
  assert.equal((await r.post("/api/todos", { title: "A to-do" })).status, 200);
  assert.equal(r.queue.list().length, 1);
  assert.equal(r.wakes(), 1);

  // The page has the token; no JSON answer does.
  assert.equal((await r.get("/")).text.includes(r.handle.token), true);
  for (const path of ["/api/state", "/api/health", "/api/settings", "/api/jobs", "/api/events"]) {
    assert.equal((await r.get(path)).text.includes(r.handle.token), false, `${path} carries no token`);
  }
});

test("the header that carries the token is the company's: in another header the token is not looked for", async (t) => {
  const r = await rig(t, { world: { company: { tokenHeader: "X-Desk-Key" } } });
  assert.equal((await r.post("/api/todos", { title: "A to-do" })).status, 200, "the token in the header the company named");
  const other = await request(r.handle.port, "POST", "/api/todos", { token: r.handle.token, body: { title: "A to-do" } });
  assert.equal(other.status, 403, "the same token in the default header is not the company's");
  assert.deepEqual(failure(other), { ok: false, error: "a POST needs the token in the X-Desk-Key header" });
  const page = await r.get("/");
  assert.ok(page.text.includes('<meta name="foreman-token-header" content="X-Desk-Key" />'), "the page names the company's header");
  assert.equal(r.queue.list().length, 1);
});

test("4. GET /api/jobs/next is not a route: 404, and no job is leased", async (t) => {
  const r = await rig(t);
  const job = task(r, "Still queued");
  assert.equal(ROUTES.some((row) => row.method === "GET" && row.path === "/api/jobs/next"), false);
  // It is asked as `/api/jobs/{id}`, the row of a job whole: there is no job called "next", and nothing is leased.
  const missing = await r.get("/api/jobs/next");
  assert.equal(missing.status, 404);
  assert.deepEqual(failure(missing), { ok: false, error: "no job next" });
  assert.equal(r.queue.get(job.id)?.status, "queued");
  assert.equal(r.queue.get(job.id)?.attempts, 0);
  assert.deepEqual(r.workers(), [], "and nobody's visit was noted");
});

test("5. PUT and DELETE: 405", async (t) => {
  const r = await rig(t);
  const job = todo(r, "A to-do");
  for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"]) {
    for (const path of ["/api/state", `/api/jobs/${job.id}/cancel`, "/"]) {
      for (const token of [undefined, r.handle.token]) {
        const refused = await request(r.handle.port, method, path, { token, body: method === "PUT" ? {} : undefined });
        assert.equal(refused.status, 405, `${method} ${path}`);
        // HEAD has no body, as it never has.
        if (method !== "HEAD") assert.deepEqual(failure(refused), { ok: false, error: "only GET and POST are answered" });
        assert.equal(refused.headers["access-control-allow-origin"], undefined);
      }
    }
  }
  // A preflight of another origin allows nothing, and a GET that names an origin tells it nothing more.
  const preflight = await request(r.handle.port, "OPTIONS", "/api/todos", {
    headers: { Origin: "http://example.test", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-foreman-token" },
  });
  assert.equal(preflight.status, 405);
  const read = await r.get("/api/health", { Origin: "http://example.test" });
  assert.equal(read.status, 200);
  assert.equal(read.headers["access-control-allow-origin"], undefined);
  assert.equal(r.queue.get(job.id)?.status, "open");
  assert.equal(r.wakes(), 0);
});
