// The handle (§7.10): what the server says of itself, the port it took, and how it ends. A server
// that is refused leaves nothing behind; one that is closed answers nothing more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ForemanError } from "../../src/core/index.ts";
import { createHttp } from "../../src/http/index.ts";
import type { Card, DrawerContext, Html } from "../../src/http/index.ts";
import { createQueue } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { freePort } from "../core/helpers/world.ts";
import { request } from "../core/helpers/request.ts";
import { answer, failure, refused, rig } from "./helpers/rig.ts";
import { task } from "./helpers/rows.ts";

/** A drawer card of the test: it loads a job whole and says its title. */
const JOB_DRAWER: Card = {
  slot: "drawer",
  kind: "job",
  load: (ctx, id) => createQueue(ctx).get(id),
  title: (item) => `Job ${(item as Job).title}`,
  render: (context: DrawerContext): Html => `<p>${(context.item as Job).title}</p>` as Html,
};

test("23. port 0: the handle says the port that was taken; the port the company names is the one listened on, unless the options give one", async (t) => {
  const r = await rig(t);
  assert.equal(r.ctx.company.server.port, 0, "the company of the rig says 0");
  assert.equal(Number.isInteger(r.handle.port) && r.handle.port > 0, true, "a port was taken, and the handle says it");
  assert.equal(r.handle.url, `http://127.0.0.1:${r.handle.port}`);
  assert.equal((await r.get("/api/health")).status, 200);
  // Two servers on 0 take two ports, each on the loopback.
  const second = await createHttp(r.ctx, r.bare());
  r.owns(() => second.close());
  assert.equal(Number.isInteger(second.port) && second.port > 0 && second.port !== r.handle.port, true);
  assert.equal(second.url, `http://127.0.0.1:${second.port}`);

  // What the company names in `server.port`: a server that is given no port in the options listens there.
  const named = await freePort();
  const company = await rig(t, { world: { company: { server: { port: named } } } });
  assert.equal(company.ctx.company.server.port, named);
  const byCompany = await createHttp(company.ctx, company.bare({ port: undefined }));
  company.owns(() => byCompany.close());
  assert.equal(byCompany.port, named);
  assert.equal(byCompany.url, `http://127.0.0.1:${named}`);
  // The options are asked first: a port given there is the one listened on.
  const other = await createHttp(company.ctx, company.bare({ port: 0 }));
  company.owns(() => other.close());
  assert.equal(Number.isInteger(other.port) && other.port > 0 && other.port !== named, true);
});

test("25. GET /api/drawer/job/{an id nobody knows} is 404 with `no job {id}`; GET /api/drawer/{a kind no card has}/{id} is 404 with `no drawer of the kind \"{kind}\"`", async (t) => {
  const r = await rig(t, { http: { cards: [JOB_DRAWER] } });
  const job = task(r, "A task");
  // Asked with what there is.
  assert.deepEqual(answer(await r.get(`/api/drawer/job/${job.id}`)), { ok: true, kind: "job", id: job.id, title: "Job A task", html: "<p>A task</p>" });
  const unknown = await r.get("/api/drawer/job/j-99");
  assert.equal(unknown.status, 404);
  assert.deepEqual(failure(unknown), { ok: false, error: "no job j-99" });
  const kind = await r.get(`/api/drawer/run/${job.id}`);
  assert.equal(kind.status, 404);
  assert.deepEqual(failure(kind), { ok: false, error: 'no drawer of the kind "run"' });
  // A name with a slash in it is one part: it is looked for as none, and nothing of it is a path.
  const slashed = await r.get("/api/drawer/job/j%2F99");
  assert.equal(slashed.status, 404);
  assert.deepEqual(failure(slashed), { ok: false, error: "no job j/99" });
  // A drawer is a GET; a POST there is no route, token or no token.
  assert.deepEqual(failure(await r.post("/api/drawer/job/j-1", {})), { ok: false, error: "no route: POST /api/drawer/job/j-1" });
  assert.equal(r.wakes(), 0);
});

test("27. a second createHttp on the port of a first that listens: rejected with `port {n} is taken`, and the first still answers", async (t) => {
  const r = await rig(t);
  const error = await refused(r, { port: r.handle.port }, "the port of the rig's own server");
  assert.ok(error instanceof ForemanError, String(error));
  assert.equal(error.code, "port.taken");
  assert.equal(error.message, `port ${r.handle.port} is taken`);
  assert.equal(r.said().length, 0, "the refusal is the error's, and is not written to stderr");
  // The first goes on: it answers, and its stream is as it was.
  assert.equal((await r.get("/api/health")).status, 200);
  assert.equal(r.handle.pages(), 0);

  // A restart: once the first is closed its port is free, and a new server takes it. The refused one held nothing.
  const port = r.handle.port;
  await r.handle.close();
  await assert.rejects(r.get("/api/health"), gone, "a closed server answers nothing");
  const again = await createHttp(r.ctx, r.bare({ port }));
  r.owns(() => again.close());
  assert.equal(again.port, port);
  assert.notEqual(again.token, r.handle.token, "a new server, a new token");
  assert.equal((await request(again.port, "GET", "/api/health")).status, 200);
  // close() is one promise: a second call does nothing, and nothing answers after it.
  await again.close();
  await again.close();
  assert.equal(again.pages(), 0);
  await assert.rejects(request(again.port, "GET", "/api/health"), gone);
});

/** Whether a request reached no server: the connection is refused, or was cut on a socket a closed server had kept open. */
function gone(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ECONNREFUSED" || (error as NodeJS.ErrnoException).code === "ECONNRESET";
}
