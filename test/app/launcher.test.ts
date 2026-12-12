// `start` of the launcher with everything it talks to faked (§6.21; tests 17 to 21 and 28 of §7.13): what it
// gives node when it starts the server, and what it lets go; when the page is opened and when never; which
// port it asks, and how long it waits, by a clock the test moves. `stop` and the probe are in
// launcher-stop.test.ts; a real start, a hard stop and a restart are in restart.test.ts, with the real server.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, symlinkSync, writeSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";
import { ADDRESS, asked, fakeLauncher, health, LOG, PID, PORT, SERVER, serverFile, WAIT_MS } from "./helpers/launcher.ts";

/** A company whose port is the one the fakes answer on. */
const company = (t: Parameters<typeof rig>[0]): Rig => rig(t, { world: { company: { server: { port: PORT } } } });

/** The start line of the log, as a start writes it. */
const startLine = (at: number): string => `--- started ${iso(at)} by the launcher ---`;

test("17. start when nothing runs: the server is spawned detached and hidden (seen through the fake spawn), the log line is written, the page is opened, and the line has address and pid", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  // Nothing answers the ask before anything is started; the server is up by the first ask of the poll.
  l.answer((_port, _route, ask) => (ask >= 2 ? health(r.world.root, PID) : null));
  const before = r.world.clock.now();
  const line = await l.start();
  assert.deepEqual(line, { ok: true, address: ADDRESS, pid: PID, opened: true, log: LOG });

  // 1. Asked once before anything is started, and then by the poll: the server answers at once, so nothing is slept and the clock stands.
  assert.deepEqual([l.calls, l.sleeps, r.world.clock.now()], [asked(PORT, PORT), [], before]);

  // 2. Node itself on the entry of the command line, `serve --root {root}`; detached, with no window and no shell; stdin closed, and
  //    stdout and stderr on the log the launcher opened; in the company's folder. And the child is let go: it outlives the command.
  assert.equal(l.spawned.length, 1);
  const [one] = l.spawned;
  const { stdio, ...flags } = one.options;
  assert.deepEqual([one.file, one.args, flags], [process.execPath, [r.entry, "serve", "--root", r.world.root], { cwd: r.world.root, detached: true, windowsHide: true, shell: false }]);
  assert.deepEqual([stdio[0], stdio[1] === stdio[2], Number.isInteger(stdio[1])], ["ignore", true, true]);
  assert.equal(l.letGo, 1);

  // The start line is in the log before the server can write; and the launcher's own handle of the log is closed again, for Windows
  // holds a file while anything has it open.
  assert.equal(r.read(LOG), `${startLine(before)}\n`);
  assert.throws(() => readFileSync(stdio[1]), /EBADF/);

  // 3. The page is opened, with the address of the line.
  assert.deepEqual(l.opened, [ADDRESS]);
});

test("18. start --quiet, with nothing running and with this company's server running: the page is not opened in either", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  l.answer((_port, _route, ask) => (ask >= 2 ? health(r.world.root, PID) : null));
  assert.deepEqual([await l.start({ quiet: true }), l.opened], [{ ok: true, address: ADDRESS, pid: PID, opened: false, log: LOG }, []]);
  l.answer(() => health(r.world.root, PID));
  assert.deepEqual([await l.start({ quiet: true }), l.opened, l.spawned.length], [{ ok: true, alreadyRunning: true, address: ADDRESS, pid: PID, opened: false }, [], 1]);
});

test("19. start when this company's server runs: alreadyRunning, nothing is spawned, and the page is opened as after a start: the fake open was asked once, with the address of the line, and opened is true", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  l.answer(() => health(r.world.root, PID));
  const line = await l.start();
  assert.deepEqual(line, { ok: true, alreadyRunning: true, address: ADDRESS, pid: PID, opened: true });
  // One ask, the opener once with the address of the line, no child, no log, and no wait.
  assert.deepEqual([l.opened, l.calls, l.spawned, l.letGo, l.sleeps], [[ADDRESS], asked(PORT), [], 0, []]);
  assert.equal(existsSync(r.file(LOG)), false, "nothing was started, and no line was written to a log");

  // The root as the disk names it is what is looked at: the same company, reached by a way up and down, is still this one.
  const detour = `${r.world.root}${sep}..${sep}${r.world.root.split(sep).pop()}`;
  l.answer(() => health(detour, PID));
  assert.equal((await l.start()).alreadyRunning, true);
});

test("19b. the root an answer names is matched as the disk names it: one that is not absolute is another program's, and a link to the company's folder is this company's (§6.21)", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  const taken = { ok: false, command: "start", error: `port ${PORT} is taken by another program: change server.port in company/config/company.json` };
  // The company's own name is a relative path, and from the folder that holds the company it is the company's folder exactly. A root is absolute:
  // whatever a relative path would name from anywhere, an answer that gives one is not the answer of a server of Foreman, and nothing of it is believed.
  const name = relative(dirname(r.world.root), r.world.root);
  assert.equal(isAbsolute(name), false, "relative by its making, wherever the test's folders lie: a path relative to the working folder is absolute when the two are on other drives");
  assert.equal(resolve(dirname(r.world.root), name), resolve(r.world.root), "the test's own check: from the folder that holds the company, the name is its folder");
  for (const said of [name, ".", "..", "company"]) {
    l.answer(() => health(said, PID));
    assert.deepEqual([await l.start(), l.opened, l.spawned.length], [taken, [], 0], JSON.stringify(said));
  }

  // A link to the company's folder names it, as the disk names it.
  const link = `${r.world.root}-link`;
  symlinkSync(r.world.root, link, process.platform === "win32" ? "junction" : "dir");
  t.after(() => rmSync(link, { recursive: true, force: true }));
  assert.notEqual(link, r.world.root);
  l.answer(() => health(link, PID));
  assert.deepEqual([await l.start(), l.spawned.length], [{ ok: true, alreadyRunning: true, address: ADDRESS, pid: PID, opened: true }, 0]);
  // And a link beside it is another company's, by its own name.
  l.answer(() => health(`${link}-desk`, PID));
  assert.equal((await l.start()).error, `port ${PORT} is held by Foreman of another company (${link}-desk): change server.port in company/config/company.json`);
});

test("20. start when another company's server answers: the error line that names the port, and nothing is opened", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  const other = `${r.world.root}-another`;
  const held = `port ${PORT} is held by Foreman of another company (${other}): change server.port in company/config/company.json`;
  l.answer(() => health(other, PID));
  assert.deepEqual([await l.start(), l.opened, l.spawned, l.sleeps], [{ ok: false, command: "start", error: held }, [], [], []], "nothing is started for a port another holds");

  // Another program answers: with a page that is no health of Foreman, or with a status that is not ok.
  const taken = `port ${PORT} is taken by another program: change server.port in company/config/company.json`;
  for (const answer of [{ rawText: "<html>A printer is here</html>" }, { httpStatus: 404 }, { ok: true, app: { root: "" } }]) {
    l.answer(() => answer);
    assert.deepEqual([await l.start(), l.opened, l.spawned], [{ ok: false, command: "start", error: taken }, [], []]);
  }

  // Another answers only once the server is started and waits: the error says who holds the port, with the log, and the page is never opened.
  const before = r.world.clock.now();
  l.answer((_port, _route, ask) => (ask === 1 ? null : health(other, PID)));
  const raced = await l.start();
  assert.deepEqual(raced, { ok: false, command: "start", error: held, log: LOG, tail: startLine(before) });
  assert.deepEqual([l.opened, l.spawned.length, l.letGo], [[], 1, 1]);
});

test("21. start when the server never answers: the error with tail, after waitMs, and nothing is opened", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  // The child ends at once, as a server does whose port is taken by a program that answers nothing (§6.21): its last lines are the tail.
  const failure = JSON.stringify({ ok: false, command: "serve", error: "port 4500 is taken" });
  l.onSpawn = (_one, logFd) => {
    for (const line of ["one", "two", "three", "four", "five", failure]) writeSync(logFd, `${line}\n`);
  };
  const before = r.world.clock.now();
  assert.deepEqual(await l.start(), {
    ok: false,
    command: "start",
    error: `the server did not answer on ${ADDRESS} in 1.5 s`,
    log: LOG,
    tail: `three\nfour\nfive\n${failure}`,
  });
  // Asked before the start, and then every 500 ms up to the end of the wait: 1.5 s of the clock, and not a moment of the machine.
  assert.deepEqual([l.calls, l.sleeps, r.world.clock.now() - before, l.opened, l.letGo], [asked(PORT, PORT, PORT, PORT, PORT), [500, 500, 500], WAIT_MS, [], 1]);

  // A program that cannot be started is said by an event, and not by a throw: it is a line of the log, and so of the tail.
  const quiet = company(t);
  const q = fakeLauncher(quiet);
  q.onSleep = () => q.spawned[0].fail(new Error("spawn a-program ENOENT"));
  const failed = await q.start({ waitMs: 300 });
  assert.deepEqual([failed.ok, failed.command, failed.error, failed.log], [false, "start", `the server did not answer on ${ADDRESS} in 0.3 s`, LOG]);
  assert.deepEqual(failed.tail, `${startLine(quiet.world.clock.now() - 300)}\nthe server could not be started: spawn a-program ENOENT`);
});

test("21b. start with server.port 0: the port asked is that of server.json, as soon as the child has written it; until then nothing is asked", async (t) => {
  const r = rig(t);
  const l = fakeLauncher(r);
  // The child never writes the file, and nothing answers: there was never a port to ask.
  const before = r.world.clock.now();
  assert.deepEqual([await l.start({ waitMs: 150 }), l.calls, l.spawned.length, l.sleeps, r.world.clock.now() - before], [
    { ok: false, command: "start", error: "the server did not answer in 0.15 s", log: LOG, tail: startLine(before) },
    [],
    1,
    [150],
    150,
  ]);
  assert.equal(existsSync(r.file(SERVER)), false);

  // A stale file of a server that is gone names a port: it is asked first, and nothing answers there.
  serverFile(r, { pid: PID - 1, port: PORT });
  const slept = l.sleeps.length;
  l.onSleep = (index) => {
    // The child comes up while the launcher sleeps, and writes its own file: the port asked is its one from then on.
    if (index === slept) serverFile(r, { pid: PID, port: PORT + 100 });
  };
  l.answer((port, _route, ask) => (port === PORT + 100 && ask >= 2 ? health(r.world.root, PID) : null));
  const line = await l.start();
  assert.deepEqual(line, { ok: true, address: `http://127.0.0.1:${PORT + 100}`, pid: PID, opened: true, log: LOG });
  // The stale port twice, before the start and by the first step of the poll; then the server's own port.
  assert.deepEqual(l.calls, asked(PORT, PORT, PORT + 100, PORT + 100));
});

test("28. start with an opener that cannot be started (a fake that throws): the line is the one of a start whose page was opened, with opened true, and nothing is said of the opener", async (t) => {
  const r = company(t);
  const l = fakeLauncher(r);
  const open = (): void => {
    throw new Error("xdg-open: not found");
  };
  l.answer((_port, _route, ask) => (ask >= 2 ? health(r.world.root, PID) : null));
  const line = await l.start({ open });
  assert.deepEqual(line, { ok: true, address: ADDRESS, pid: PID, opened: true, log: LOG });
  l.answer(() => health(r.world.root, PID));
  assert.deepEqual(await l.start({ open }), { ok: true, alreadyRunning: true, address: ADDRESS, pid: PID, opened: true });
  // Nothing of it is in the log, and the start is the same as any other.
  assert.deepEqual([r.read(LOG).split("\n").filter((text) => text.includes("xdg-open")), l.letGo], [[], 1]);
});
