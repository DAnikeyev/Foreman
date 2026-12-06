// The shared helpers themselves, as the tests of every area use them: a clock, a world, a folder
// that goes, a wait, a port, a child process and a request to the loopback.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { execute, nextId, openLedger } from "../../src/core/index.ts";
import { json, request } from "./helpers/request.ts";
import { fakeClock } from "./helpers/clock.ts";
import { configError } from "./helpers/check.ts";
import { deadPid, freePort, makeTempDir, makeWorld, removeDir, runNode, sleep, until } from "./helpers/world.ts";

test("the clock of a test moves only when the test moves it", () => {
  const clock = fakeClock();
  assert.equal(clock.now(), Date.parse("2026-01-15T09:00:00.000Z"));
  assert.equal(clock.now(), Date.parse("2026-01-15T09:00:00.000Z"), "it does not move by itself");
  clock.advance(3_600_000);
  assert.equal(clock.now(), Date.parse("2026-01-15T10:00:00.000Z"));
  clock.advance(-1_800_000);
  assert.equal(clock.now(), Date.parse("2026-01-15T09:30:00.000Z"), "a test may move its clock back, as the operator may move the machine's");
  clock.set(5);
  assert.equal(clock.now(), 5);
  assert.equal(fakeClock(99).now(), 99);
});

test("makeWorld makes a company in a temporary folder, opens it on the clock of the test, and removes it with everything it opened", async (t) => {
  const clock = fakeClock();
  const world = makeWorld({
    company: { name: "Desk" },
    roles: { roles: [] },
    pipelines: { pipelines: [] },
    transports: { transports: {} },
    files: { "company/roles/researcher/charter.md": "# Charter", "company/config/instructions.md": "# Instructions" },
    clock,
  });
  t.after(() => world.close());
  assert.equal(world.clock, clock);
  assert.equal(world.ctx.root, world.root, "the root of the context and of the world are one text");
  assert.equal(world.ctx.clock, clock.now);
  assert.equal(world.ctx.company.name, "Desk");
  assert.equal(world.paths, world.ctx.paths);
  assert.equal(world.read("company/config/company.json"), JSON.stringify({ name: "Desk" }, null, 2));
  assert.equal(world.read("company/config/roles.json"), JSON.stringify({ roles: [] }, null, 2));
  assert.equal(world.read("company/config/pipeline.json"), JSON.stringify({ pipelines: [] }, null, 2));
  assert.equal(world.read("company/config/transports.json"), JSON.stringify({ transports: {} }, null, 2));
  assert.equal(world.read("company/roles/researcher/charter.md"), "# Charter");
  assert.equal(world.read("company/config/instructions.md"), "# Instructions");
  assert.equal(existsSync(world.paths.ledger), true);

  world.write("company/reports/a.md", "written after the opening, in a folder that was not there");
  assert.equal(world.read("company/reports/a.md"), "written after the opening, in a folder that was not there");

  // What another process is: the same root, the same clock, the same ledger.
  const other = world.reopen();
  assert.equal(other.root, world.root);
  assert.equal(other.clock, clock.now);
  assert.equal(nextId(other, "job"), "j-1");
  assert.equal(nextId(world.ctx, "job"), "j-2", "the two share one ledger");

  await world.close();
  assert.equal(existsSync(world.root), false, "the folder is gone");
  assert.equal(other.ledger.isOpen, false, "and the context of the reopening was closed with the first");
  await world.close();
});

test("a company the opening refuses leaves no folder behind", () => {
  // It is found by what it alone holds: the tests of other areas run on this machine at the same
  // time, and they make and remove worlds of their own.
  const refused = { nobodyKnowsThis: true };
  const left = (): string[] =>
    readdirSync(tmpdir())
      .filter((name) => name.startsWith("foreman-test-"))
      .filter((name) => {
        try {
          return readFileSync(join(tmpdir(), name, "company", "config", "company.json"), "utf8") === JSON.stringify(refused, null, 2);
        } catch {
          return false;
        }
      });
  assert.deepEqual(left(), []);
  configError(() => makeWorld({ company: refused }), /company\/config\/company\.json: unknown field "nobodyKnowsThis"/);
  assert.deepEqual(left(), [], "the folder of the company that was refused is gone");
});

test("removeDir removes a folder and what is in it; a folder that is not there is no work", async (t) => {
  const base = makeTempDir("foreman-remove-");
  t.after(() => removeDir(base));
  mkdirSync(join(base, "a", "b", "c"), { recursive: true });
  writeFileSync(join(base, "a", "b", "x.txt"), "x");
  writeFileSync(join(base, "a", "b", "c", "deep.txt"), "deep");
  await removeDir(join(base, "a"));
  assert.equal(existsSync(join(base, "a")), false);
  await removeDir(join(base, "a"));
  assert.deepEqual(readdirSync(base), []);
});

test("removeDir says what holds a folder it cannot remove, and says it in seconds: a test that forgot to close does not hold the suite", async (t) => {
  const base = makeTempDir("foreman-remove-held-");
  const file = join(base, "held", "foreman.db");
  mkdirSync(dirname(file), { recursive: true });
  const held = openLedger(file);
  t.after(async () => {
    held.close();
    await removeDir(base);
  });
  if (process.platform !== "win32") {
    // Another system removes a file that is open: the folder goes, and the connection stays whole.
    await removeDir(join(base, "held"));
    assert.equal(existsSync(join(base, "held")), false);
    return;
  }
  const started = performance.now();
  await assert.rejects(
    removeDir(join(base, "held")),
    /^Error: the folder .* could not be removed \(.*\)\. Close the ledger, the server and every child of the test first: Windows removes no file that is still open$/,
  );
  const took = performance.now() - started;
  assert.ok(took < 10_000, `it gave up in a few seconds, and took ${Math.round(took)} ms`);
  assert.equal(existsSync(file), true, "and it is still a ledger: what could not be removed is left whole");
  assert.equal(execute(held, "INSERT INTO counters (name, value) VALUES ('job', 1)"), 1);
  held.close();
  await removeDir(join(base, "held"));
  assert.equal(existsSync(join(base, "held")), false, "closed, it goes at once");
});

test("until polls every 25 ms, ends when what it waits for is there, and says what it waited for when it gives up", async () => {
  let polls = 0;
  const ready = performance.now();
  await until(() => (polls += 1) >= 3, "three polls");
  assert.equal(polls, 3);
  // The timers of the loop count from the start of the turn of the loop in which they were made, and
  // that turn began a little before `ready` was read: two of them are 50 ms, less a little.
  assert.ok(performance.now() - ready >= 45, `two waits of 25 ms, and it took ${Math.round(performance.now() - ready)} ms`);

  const started = performance.now();
  await assert.rejects(until(async () => false, "the server to answer", 150), /^Error: timed out waiting for the server to answer$/);
  const waited = performance.now() - started;
  assert.ok(waited >= 150 && waited < 2000, `it gave up after its timeout, after ${Math.round(waited)} ms`);
  let seen = 0;
  await assert.rejects(until(() => (seen += 1, false), "never", 130));
  assert.ok(seen >= 3 && seen <= 9, `it looked every 25 ms: ${seen} looks in 130 ms`);
});

test("sleep waits as long as asked", async () => {
  const started = performance.now();
  await sleep(60);
  // A timer counts from the start of the turn of the loop that made it, which began a little before
  // `started` was read: on the clock of the test the wait is the time asked, less that little.
  const waited = performance.now() - started;
  assert.ok(waited >= 55 && waited < 1000, `it waited the 60 ms asked for less a little, and waited ${Math.round(waited)} ms`);
});

test("freePort gives a port nobody listens on, and a server can take it", async () => {
  const port = await freePort();
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  await assert.rejects(request(port, "GET", "/"), /ECONNREFUSED/);
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  assert.equal((server.address() as AddressInfo).port, port);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("deadPid gives a pid no process runs under", () => {
  const pid = deadPid();
  assert.ok(Number.isInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH");
  assert.notEqual(pid, process.pid);
});

test("runNode gives what a child printed and how it ended, gives it its folder and its variables, and stops one that does not end", async (t) => {
  const root = makeTempDir("foreman-run-node-");
  t.after(() => removeDir(root));
  const quick = await runNode(["--input-type=module", "--eval", 'process.stdout.write("one line\\n"); process.stderr.write("a diagnostic\\n"); process.exitCode = 3;']);
  assert.deepEqual(quick, { code: 3, out: "one line\n", err: "a diagnostic\n" });
  const placed = await runNode(["--input-type=module", "--eval", 'process.stdout.write(JSON.stringify([process.cwd(), process.env.FAKE_WORKER_EXIT ?? "none"]))'], {
    cwd: root,
    env: { FAKE_WORKER_EXIT: "7" },
  });
  assert.deepEqual(JSON.parse(placed.out), [root, "7"], "the child runs in the folder given, with the variables given");
  const started = performance.now();
  const stuck = await runNode(["--input-type=module", "--eval", "setTimeout(() => {}, 60000);"], { timeoutMs: 400 });
  assert.equal(stuck.code, null, "a child that did not end was stopped, and is said to be");
  assert.equal(stuck.out, "");
  assert.ok(performance.now() - started < 10_000);
});

test("request asks the loopback with the path exactly as given, and json reads the answer", async (t) => {
  const seen: { method: string; url: string; body: string; headers: IncomingMessage["headers"] }[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.setEncoding("utf8").on("data", (chunk: string) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ method: String(incoming.method), url: String(incoming.url), body, headers: incoming.headers });
      const ok = incoming.url !== "/missing";
      outgoing.statusCode = ok ? 200 : 404;
      outgoing.setHeader("Content-Type", "application/json");
      outgoing.end(JSON.stringify({ ok, method: incoming.method, url: incoming.url, body }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const home = await request(port, "GET", "/api/state");
  assert.equal(home.status, 200);
  assert.equal(home.headers["content-type"], "application/json");
  assert.deepEqual(json(home), { ok: true, method: "GET", url: "/api/state", body: "" });

  // A value that is no string goes as JSON; the token goes where the company file names it by default.
  await request(port, "POST", "/api/tasks", { token: "a-word-of-the-test", body: { role: "researcher" } });
  assert.equal(seen.at(-1)?.body, '{"role":"researcher"}');
  assert.equal(seen.at(-1)?.headers["x-foreman-token"], "a-word-of-the-test");
  assert.equal(seen.at(-1)?.headers["content-type"], "application/json");

  // A string goes as it is, and a header of the test goes with it.
  await request(port, "POST", "/api/settings/queue", { body: '{"attempts":4}', headers: { "X-Of-The-Test": "yes" } });
  assert.equal(seen.at(-1)?.body, '{"attempts":4}');
  assert.equal(seen.at(-1)?.headers["x-foreman-token"], undefined);
  assert.equal(seen.at(-1)?.headers["x-of-the-test"], "yes");

  const missing = await request(port, "GET", "/missing");
  assert.equal(missing.status, 404);
  assert.deepEqual(json(missing), { ok: false, method: "GET", url: "/missing", body: "" });

  // The path is sent as it was given: the server is the one to refuse what it should.
  await request(port, "GET", "/media/../../company/config/company.json");
  assert.equal(seen.at(-1)?.url, "/media/../../company/config/company.json");
  await request(port, "GET", "/api/events?before=5&limit=2");
  assert.equal(seen.at(-1)?.url, "/api/events?before=5&limit=2");

  await assert.rejects(request(await freePort(), "GET", "/"), /ECONNREFUSED/);
});
