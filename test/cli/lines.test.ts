// The one line of every command (§6.18): a JSON object with `ok`, and nothing else on stdout. What
// goes wrong is the error line with the command's name and the code 1: a command nobody knows, an
// argument that is missing, an option that is not one of the command's.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { COMMANDS } from "../../src/cli/index.ts";
import { NAME, VERSION } from "../../src/core/index.ts";
import { makeTempDir } from "../core/helpers/world.ts";
import { rig } from "./helpers/rig.ts";

test("1. every command of COMMANDS prints exactly one line, a JSON object with ok, and exits 0", async (t) => {
  const r = rig(t);
  // What the commands act on, made before the first of them runs. The clock stands, so the oldest is the lowest id.
  const reported = r.task("writer", "Write the first report.");
  const taken = r.task();
  const cancelled = r.task();
  const parked = r.task();
  const todo = r.todo();
  const waiting = r.waiting();
  const rejected = r.waiting();
  const failed = r.failed();
  r.write(reported.writes[0], "# Report\n\nAll is written.\n");
  // `init` needs a folder with no company in it: one of the test's own.
  const empty = makeTempDir("foreman-cli-");
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  r.wire();

  /** What a command is given after its name: read from the company as it stands when the command comes. One that needs nothing has no entry. */
  const after: Record<string, () => string[]> = {
    "tick next": () => ["--as", "ann"],
    "tick done": () => [reported.id, "--ok", reported.writes[0]],
    worker: () => ["--as", "ben"],
    "worker stop": () => ["--as", "ben"],
    "automation print": () => ["--as", "ann"],
    init: () => ["--root", empty],
    "job show": () => [cancelled.id],
    "job cancel": () => [cancelled.id],
    "job park": () => [parked.id],
    "job retry": () => [parked.id],
    "job done": () => [todo.id, "--note", "Seen."],
    "task add": () => ["writer", "Write a note.", "--title", "A note"],
    "todo add": () => ["Read the report", "--note", "When there is time."],
    "role show": () => ["writer"],
    "timer show": () => ["routine"],
    "timer set": () => ["routine", '{"kind":"interval","everyMinutes":120}'],
    "timer on": () => ["routine"],
    "timer off": () => ["routine"],
    "timer fire": () => ["routine"],
    "run show": () => [started],
    "run cancel": () => [started],
    "run continue": () => [waiting],
    "run reject": () => [rejected],
    "run retry": () => [failed],
    "settings set": () => ["queue", '{"attempts":4}'],
  };
  let started = "";

  for (const def of COMMANDS) {
    const run = await r.run(...def.name.split(" "), ...(after[def.name]?.() ?? []));
    assert.equal(run.code, 0, `"${def.name}" ends with 0: ${run.raw}`);
    assert.equal(run.line.ok, true, `"${def.name}" says ok: ${run.raw}`);
    assert.deepEqual(run.err, [], `"${def.name}" writes nothing to stderr`);
    if (def.name === "run start") started = String((run.line.run as { id: string }).id);
  }
  // What the commands left is what each says it did.
  const statusOf = (job: { id: string }): unknown => r.queue.get(job.id)?.status;
  assert.equal(statusOf(reported), "done");
  assert.equal(r.queue.get(taken.id)?.leasedBy, "ben", "`worker --as ben` leased a job for ben");
  assert.equal(statusOf(cancelled), "cancelled");
  assert.equal(statusOf(parked), "queued", "parked, and then retried");
  assert.equal(statusOf(todo), "done");
  assert.equal(r.queue.list({ kind: "todo" }).length, 4, "the two gates of the waiting runs, the to-do the test opened, and the one `todo add` opened");
  assert.deepEqual(
    r.calls.map((one) => one.which),
    // `tick done --ok` accepts a report: it asks for what the company's modules add to an acceptance. `status` and `doctor` each ask for the extensions and then for the probe. `settings` and `settings set` ask for the extensions alone.
    ["extensions", "extensions", "probe", "extensions", "probe", "serve", "start", "stop", "extensions", "extensions"],
    "the extensions for the report `tick done` accepts; the extensions and the probe for `status` and for `doctor`; serve, start and stop through the wiring; the extensions for `settings` and for `settings set`",
  );
});

test("2. an error prints the error line with the command's name and exits 1; stdout has nothing else", async (t) => {
  const r = rig(t);
  const one = await r.run("version", "extra");
  assert.equal(one.code, 1);
  assert.deepEqual(one.line, { ok: false, command: "version", error: 'unknown argument "extra": version' });
  const two = await r.run("job", "show", "j-nope");
  assert.equal(two.code, 1);
  assert.deepEqual(two.line, { ok: false, command: "job show", error: "no job j-nope" });
  assert.deepEqual(two.err, [], "a refusal leaves no trace on stderr: its line says all");
  // The line is one line of JSON and nothing else: no text before it, none after.
  assert.equal(two.raw, JSON.stringify(two.line));
  assert.equal(two.raw.endsWith("\n"), false, "the line break is the stream's, and the line holds none");
});

test("3. an unknown command and a missing argument: the two messages of §6.18", async (t) => {
  const r = rig(t);
  const list = COMMANDS.map((one) => one.name).join(", ");
  const unknown = await r.run("frobnicate", "now");
  assert.equal(unknown.code, 1);
  assert.deepEqual(unknown.line, { ok: false, command: "frobnicate", error: `unknown command "frobnicate": the commands are ${list}` });
  // The first word begins commands of two words and is no command of one: the two are named.
  const two = await r.run("job", "frobnicate");
  assert.deepEqual(two.line, { ok: false, command: "job frobnicate", error: `unknown command "job frobnicate": the commands are ${list}` });
  // The option of the root stands after the words of the command, never before them.
  const first = await r.run("--root", r.root, "status");
  assert.equal(first.line.command, "--root");
  assert.equal(first.line.error, `unknown command "--root": the commands are ${list}`);

  const missing = await r.run("job", "show");
  assert.equal(missing.code, 1);
  assert.deepEqual(missing.line, { ok: false, command: "job show", error: "{id} is needed: job show {id}" });
  const both = await r.run("timer", "set", "routine");
  assert.equal(both.line.error, "{spec} is needed: timer set {id} {spec}");
  const report = await r.run("tick", "done", "j-1");
  assert.equal(report.line.error, "--ok or --fail is needed: tick done {id} --ok {file} --fail {reason} --usage {json}");
});

test("3b. an option that is not one of the command's, one without its word, a word that is not a whole number, and a choice that is not one: the error line says which and what to give", async (t) => {
  const r = rig(t);
  const usage = (name: string): string => COMMANDS.find((one) => one.name === name)?.usage ?? "";
  const cases: [command: string, words: string[], error: string][] = [
    ["job list", ["job", "list", "--nope", "x"], `unknown option "--nope": ${usage("job list")}`],
    ["job list", ["job", "list", "--limit"], `--limit is needed: ${usage("job list")}`],
    ["job list", ["job", "list", "--limit", "x"], '--limit must be a whole number from 1 up (got "x")'],
    ["job list", ["job", "list", "--limit", "1.5"], '--limit must be a whole number from 1 up (got "1.5")'],
    ["job list", ["job", "list", "--limit", "0"], '--limit must be a whole number from 1 up (got "0")'],
    ["job list", ["job", "list", "--status", "nope"], '--status must be one of queued, leased, done, failed, cancelled, parked, open (got "nope")'],
    ["job list", ["job", "list", "--kind", "note"], '--kind must be one of tick, task, todo (got "note")'],
    ["tick next", ["tick", "next", "--as"], `--as is needed: ${usage("tick next")}`],
    ["tick next", ["tick", "next", "--kind", "note"], '--kind must be one of tick, task (got "note")'],
    ["tick done", ["tick", "done", "j-1", "--ok", "a", "--fail", "b"], `--ok and --fail were both given: give one of them. ${usage("tick done")}`],
    ["status", ["status", "--root"], "--root is needed: --root {dir}"],
    ["status", ["status", "--root", "  "], "--root is needed: --root {dir}"],
    ["serve", ["serve", "--port", "70000"], '--port must be a whole number from 0 to 65535 (got "70000")'],
    ["serve", ["serve", "--port", "-1"], '--port must be a whole number from 0 to 65535 (got "-1")'],
    ["help", ["help", "version"], 'unknown argument "version": help'],
    ["usage", ["usage", "--days", "x"], '--days must be a whole number (got "x")'],
  ];
  for (const [command, words, error] of cases) {
    const run = await r.run(...words);
    assert.deepEqual(run.line, { ok: false, command, error }, words.join(" "));
    assert.equal(run.code, 1, `${words.join(" ")} ends with 1`);
  }
  // Nothing was leased while the lines were wrong: the company is as it was.
  assert.deepEqual(r.queue.list(), []);
});

test("3c. a reason may begin with two dashes: the word after an option is its value, unless it is another option of the command", async (t) => {
  const r = rig(t);
  const job = r.task();
  await r.run("tick", "next", "--as", "ann");
  const failed = await r.run("tick", "done", job.id, "--fail", "-- the file was locked");
  assert.equal(failed.code, 0);
  assert.equal((failed.line.job as { error: string }).error, "after 1 attempt: -- the file was locked");
});

test("21. help names every command of COMMANDS, with its usage and its about; version says the name and the version", async (t) => {
  const r = rig(t);
  const help = await r.run("help");
  assert.equal(help.code, 0);
  assert.deepEqual(help.line, { ok: true, commands: COMMANDS.map(({ name, usage, about }) => ({ name, usage, about })) });
  const version = await r.run("version");
  assert.deepEqual(version.line, { ok: true, name: NAME, version: VERSION });
  // A line that says nothing asks for the list.
  const bare = await r.run();
  assert.deepEqual(bare.line, help.line);
  assert.equal(bare.code, 0);
});
