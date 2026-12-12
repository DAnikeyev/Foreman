// A headless transport with the spawner it has when none is given: node:child_process starts real
// programs. They are the shared fake worker program and the talker of the helpers (real.ts starts it):
// neither calls a model, needs a network or opens a window. Every child, and the grandchild of one
// test, is gone before its test ends: Windows removes no folder a process still has open.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import { createHeadlessTransport, loadTransports } from "../../src/transports/index.ts";
import { FAKE_WORKER, until } from "../core/helpers/world.ts";
import { promptFile, promptWritten, rig, STOPPED, stopped } from "./helpers/rig.ts";
import { A_WHILE, alive, endProcess, failedSaying, lines, PATIENCE, startReal, talkerLog, talkerSaid } from "./helpers/real.ts";

test("29. a transport whose deps have no spawn starts its children with node:child_process: the fake worker program writes the report, and the job is done", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  // The command is the one the document gives a headless transport in a test, read from the file of the company as the composition root reads it.
  const log = join(r.world.root, "worker.log");
  r.world.write(
    "company/config/transports.json",
    JSON.stringify({ transports: { cli: { title: "Fake worker", command: ["{node}", FAKE_WORKER, "--prompt-file", "{promptFile}", "--log", log] } } }),
  );
  const [config] = loadTransports(r.world.ctx);
  assert.ok(config !== undefined);
  assert.deepEqual([config.id, config.title, config.concurrency, config.cwd, config.env], ["cli", "Fake worker", 1, ".", {}]);
  const lines: string[] = [];
  // No spawner and no sleep: the children are real, and a look comes by a timer of the machine.
  const handle = createHeadlessTransport(config).start({
    ctx: r.world.ctx,
    queue: r.queue,
    lookMs: 20,
    log: (line) => {
      lines.push(line);
    },
  });
  r.stops.push(handle);

  const job = r.task();
  await until(() => r.queue.get(job.id)?.status === "done", "the job to be done", PATIENCE);
  assert.deepEqual(handle.state(), { id: "cli", running: [], lastExit: { jobId: job.id, code: 0, at: iso(r.t0), tail: "" }, lastError: null }, "the fake worker writes nothing to its output, and ended with 0");
  // What the worker says of itself: it read the whole prompt from its file, and wrote the report where the prompt says, under the root that was its folder.
  const said = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(said.length, 1);
  assert.deepEqual([said[0]?.ok, said[0]?.promptFile, said[0]?.file, said[0]?.exit], [true, promptFile(r, job), r.report(job), 0]);
  // The same file, as the machine spells each path.
  assert.equal(realpathSync.native(String(said[0]?.wrote)), realpathSync.native(r.file(r.report(job))));
  assert.equal(promptWritten(r, job), job.prompt);
  assert.match(readFileSync(r.file(r.report(job)), "utf8"), /^# Report of the fake worker/);
  assert.match(lines[0] ?? "", new RegExp(`^transport cli: ${job.id} attempt 1: the program started \\(pid [1-9][0-9]*\\)$`));
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["done", null]]);
  await stopped(handle);
  assert.deepEqual(handle.state().running, []);
});

test("30. with a real child: the env of the deps reaches it under the env of the transport, and it runs in the folder the transport names", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  mkdirSync(r.file("work/deep"), { recursive: true });
  const job = r.task();
  const it = startReal(
    r,
    { cwd: "work/deep", env: { FOREMAN_TEST_VALUE: "from the transport" } },
    { env: { ...process.env, FOREMAN_TEST_FROM_DEPS: "from the deps", FOREMAN_TEST_VALUE: "from the deps" } },
  );
  await until(() => talkerSaid(r).length === 1, "the talker to say where it was started", PATIENCE);
  const line = talkerSaid(r)[0];
  assert.deepEqual([line?.given, line?.fromDeps], ["from the transport", "from the deps"]);
  // The same folder, as the machine spells it.
  assert.equal(realpathSync.native(String(line?.cwd)), realpathSync.native(r.file("work/deep")));
  // Every argument with its placeholders filled, and no shell between: what was started is Node itself, and that it was the talker is what it wrote.
  assert.deepEqual(line?.args, ["--log", talkerLog(r), "--prompt-file", promptFile(r, job), "--job", job.id]);
  assert.equal(promptWritten(r, job), job.prompt);

  // The talker writes no report: the transport reports for it, and the refusal is what fails the attempt.
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed", PATIENCE);
  assert.deepEqual([it.state().lastExit?.code, it.state().lastError?.slice(0, `${job.id} is not accepted: `.length)], [0, `${job.id} is not accepted: `]);
});

test("the pid the state gives is the program's own, and a process of the machine: a stop ends it by its handle", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = startReal(r, { env: { TALK_FOREVER: A_WHILE } });
  await until(() => talkerSaid(r).length === 1, "the talker to say its pid", PATIENCE);
  const pid = it.state().running[0]?.pid ?? 0;
  assert.deepEqual([it.state().running, alive(pid), talkerSaid(r)[0]?.pid], [[{ jobId: job.id, attempt: 1, pid, startedAt: iso(r.t0) }], true, pid]);
  assert.equal(r.queue.get(job.id)?.status, "leased");

  await stopped(it);
  assert.deepEqual([alive(pid), r.queue.get(job.id)?.status, r.queue.get(job.id)?.error], [false, "queued", `after 1 attempt: ${STOPPED}`]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", STOPPED]]);
  const state = it.state();
  assert.deepEqual([state.running.length, state.lastExit?.code, state.lastExit?.jobId, state.lastError], [0, null, job.id, STOPPED]);
});

test("stop() with two children: each is ended by its handle, and none is left when it resolves", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const jobs = [r.task(), r.task()];
  const it = startReal(r, { concurrency: 2, env: { TALK_FOREVER: A_WHILE } });
  await until(() => talkerSaid(r).length === 2, "two children to be started", PATIENCE);
  const pids = talkerSaid(r).map((line) => Number(line.pid));
  assert.deepEqual([pids.every((pid) => alive(pid)), it.state().running.map((one) => one.jobId).sort()], [true, jobs.map((job) => job.id).sort()]);

  await stopped(it);
  assert.deepEqual([pids.some((pid) => alive(pid)), it.state().running.length], [false, 0]);
  for (const job of jobs) {
    assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.error], ["queued", 1, `after 1 attempt: ${STOPPED}`]);
  }
  assert.deepEqual(
    r.attempts().map((row) => [row.outcome, row.error]),
    jobs.map(() => ["failed", STOPPED]),
  );
});

test("what a child wrote is kept in part: its last 20 lines, and the message of its failure holds them", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const { tail, error } = await failedSaying(r, job, { TALK_LINES: "35", TALK_EXIT: "2", TALK_STREAM: "err" });
  const kept = lines(16, 35).join("\n");
  const reason = `the worker program "Talker" exited with code 2: ${kept}`;
  assert.deepEqual([tail, error], [kept, `after 1 attempt: ${reason}`]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", reason]]);
});

test("what a child wrote to both its streams is kept", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const { tail } = await failedSaying(r, job, { TALK_LINES: "35", TALK_EXIT: "2" });
  // Twenty lines and no other, each of them one the talker wrote, and none twice.
  const kept = tail.split("\n");
  assert.equal(kept.length, 20);
  assert.equal(new Set(kept).size, 20);
  assert.ok(kept.every((line) => /^line ([1-9]|[12][0-9]|3[0-5])$/.test(line)), `the lines are the talker's: ${JSON.stringify(kept)}`);
  // The order in which two pipes come to be read is the machine's; the lines of one pipe keep their own.
  const numbers = kept.map((line) => Number(line.slice(5)));
  for (const rest of [0, 1]) {
    const ofOneStream = numbers.filter((number) => number % 2 === rest);
    assert.deepEqual(ofOneStream, [...ofOneStream].sort((a, b) => a - b));
  }
  assert.deepEqual([numbers.some((number) => number % 2 === 1), numbers.some((number) => number % 2 === 0)], [true, true], "stdout and stderr both");
});

test("twenty lines too long for one reason: the newest that fit are kept, from their end", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const { tail, reason, error } = await failedSaying(r, job, { TALK_LINES: "35", TALK_LINE_CHARS: "60", TALK_EXIT: "3", TALK_STREAM: "err" });
  const expected = 'the worker program "Talker" exited with code 3: …\n' + lines(29, 35, 60).join("\n");
  assert.deepEqual([tail, reason, reason.length, error], [lines(16, 35, 60).join("\n"), expected, 476, `after 1 attempt: ${expected}`], "the whole tail is kept for the page, and the reason is cut to its 500 characters (§6.2.13)");
});

test("a line longer than any kept whole is cut at its thousandth character, and in a reason from its end", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const { tail, reason, error } = await failedSaying(r, job, { TALK_LINES: "0", TALK_LONG: "1500", TALK_EXIT: "5" });
  // The line as kept is a thousand characters and the mark; the reason holds the end of it that fits.
  const expected = `the worker program "Talker" exited with code 5: …${"x".repeat(449)}…`;
  assert.deepEqual([tail, reason, reason.length, error], [`${"x".repeat(1000)}…`, expected, 499, `after 1 attempt: ${expected}`]);
});

test("a line that ends as a program of Windows writes it, with a return before the break: the return is not kept", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  // On one stream, where the lines keep their order: the order of two pipes is the machine's.
  const { tail, error } = await failedSaying(r, job, { TALK_LINES: "3", TALK_STREAM: "err", TALK_CRLF: "1", TALK_EXIT: "1" });
  assert.deepEqual([tail, error], ["line 1\nline 2\nline 3", `after 1 attempt: the worker program "Talker" exited with code 1: line 1\nline 2\nline 3`]);
});

test("what a program wrote at once, as a pipe hands it over in pieces: every line is found again, the empty ones too, and the last with no break", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  // Written: "line 1", a return apart from its break, an empty line, "line 3", an empty line, and "line 5" with no break.
  const { tail, error } = await failedSaying(r, job, { TALK_PIECES: "1", TALK_EXIT: "1" });
  assert.deepEqual([tail, error], ["line 1\n\nline 3\n\nline 5", `after 1 attempt: the worker program "Talker" exited with code 1: line 1\n\nline 3\n\nline 5`]);
});

test("a program that is not there: no child runs, and the attempt is failed with what the system said, which names the program", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = startReal(r, { command: [join(r.world.root, "no-such-program"), "{promptFile}"] });
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed", PATIENCE);
  const error = r.queue.get(job.id)?.error ?? "";
  assert.match(error, /^after 1 attempt: the worker program "Talker" could not be started: spawn .*no-such-program ENOENT$/);
  // No child ran, so none exited: only the fault is kept, once.
  const reason = error.slice("after 1 attempt: ".length);
  assert.deepEqual([it.state().lastExit, it.state().lastError, it.state().running.length], [null, reason, 0]);
  assert.deepEqual(r.attempts().map((row) => [row.outcome, row.error]), [["failed", reason]]);
  assert.equal(promptWritten(r, job), job.prompt, "the prompt file was written before anything was started");
});

test("a script that is not there: the program runs, fails, and the end of what it said is kept for the reason", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = startReal(r, { command: ["{node}", "no-such-script.ts"] });
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed", PATIENCE);
  const reason = String(r.attempts()[0]?.error ?? "");
  // Node says why at the start of its message and how at the end: what is kept is the end of it, to its last line, as of any program that failed (§6.12, step 5).
  assert.match(reason, /^the worker program "Talker" exited with code 1: /);
  assert.match(reason, /MODULE_NOT_FOUND/);
  assert.match(reason, /\nNode\.js v\d[^\n]*$/, "the last line the program wrote is the last line of the reason");
  assert.ok(reason.length <= 500, `the reason is cut to its 500 characters (§6.2.13): ${reason.length}`);
  assert.equal(r.queue.get(job.id)?.error, `after 1 attempt: ${reason}`);
  assert.deepEqual([it.state().lastExit?.code, it.state().lastExit?.jobId, it.state().running.length, it.state().lastError], [1, job.id, 0, reason]);
});

test("a child that is gone while a grandchild of its keeps its output open: its end is seen all the same, and nothing waits for ever", { timeout: PATIENCE }, async (t) => {
  const r = rig(t);
  const job = r.task();
  const it = startReal(r, { env: { TALK_LEAVE_CHILD: A_WHILE } });
  // The grandchild has the folder of the company as its own: it is ended by its pid before the folder goes, wherever the test stopped.
  let grandchild = 0;
  try {
    await until(() => talkerSaid(r).some((line) => line.grandchild !== undefined), "the talker to say the pid of its grandchild", PATIENCE);
    grandchild = Number(talkerSaid(r).find((line) => line.grandchild !== undefined)?.grandchild);
    assert.equal(alive(grandchild), true);

    // The talker is gone, and its pipes are still open in its grandchild, which lives on: the exit is taken about a second later, and not waited in for (§6.12, step 4).
    // The grandchild would go by itself after a while: that the attempt was ended while it still lives says that its end was not waited in for.
    await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed", PATIENCE);
    assert.equal(alive(grandchild), true);
    assert.equal(r.queue.get(job.id)?.error, 'after 1 attempt: the worker program "Talker" exited with code 4: it wrote nothing');
    assert.deepEqual([it.state().lastExit?.code, it.state().lastExit?.jobId, it.state().running.length], [4, job.id, 0]);
    await stopped(it);
  } finally {
    await endProcess(grandchild);
  }
  assert.equal(alive(grandchild), false);
});
