// The root of the company (§6.18, §7.11): where a command looks for it, what it says when it is not a
// company, what the wiring is given, and the command line as a process of its own.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../../src/cli/index.ts";
import { closeCtx } from "../../src/core/index.ts";
import { NAME, VERSION } from "../../src/core/index.ts";
import { makeTempDir, runNode } from "../core/helpers/world.ts";
import type { Call, Rig } from "./helpers/rig.ts";
import { noModule, rig } from "./helpers/rig.ts";

/** The entry of the command line, as a process is started on it. */
const ENTRY = fileURLToPath(new URL("../../src/cli/main.ts", import.meta.url));
/** How the five roads to the wiring come, in the order `five` calls them. */
const FIVE: Call["which"][] = ["serve", "start", "stop", "extensions", "probe", "extensions"];

/** Calls the five roads to the wiring once: `serve`, `start`, `stop`, `status` (its probe) and `settings` (its extensions), each with `option` after them. */
async function five(r: Rig, ...option: string[]): Promise<void> {
  for (const argv of [["serve"], ["start", "--quiet"], ["stop"], ["status"], ["settings"]]) {
    const run = await r.run(...argv, ...option);
    assert.equal(run.code, 0, `${argv.join(" ")} ends with 0: ${run.raw}`);
  }
}

/** Says that the calls made since `from` are the five, each given the root of the company, absolute. */
function givenRoot(r: Rig, from: number): void {
  const made = r.calls.slice(from);
  assert.deepEqual(made.map((one) => one.which), FIVE);
  for (const call of made) {
    assert.equal(isAbsolute(call.root), true, `${call.which} was given an absolute root: ${call.root}`);
    assert.equal(realpathSync.native(call.root), r.root, `${call.which} was given the root of the company`);
  }
}

test("4. --root and FOREMAN_ROOT say where the company is; a folder that is not a company is refused with the message that names init", async (t) => {
  const r = rig(t);
  r.task();
  // The session says it (FOREMAN_ROOT, which the rig set): the command needs no option.
  const session = await r.run("job", "list");
  assert.equal(session.code, 0);
  assert.equal((session.line.jobs as unknown[]).length, 1);

  // The option says it over the session.
  const option = await r.run("job", "list", "--root", r.root);
  assert.equal((option.line.jobs as unknown[]).length, 1);

  // A folder that is not a company: the option wins over the session, and the message says where to start.
  const empty = makeTempDir("foreman-cli-");
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const refused = await r.run("job", "list", "--root", empty);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.line, {
    ok: false,
    command: "job list",
    error: `there is no company here: ${empty} has no company/config/company.json. Run "foreman init" first`,
  });
  // The command line makes no company of the defaults where there is none (§6.18), as a library does.
  assert.deepEqual(readdirSync(empty), []);

  // A folder that is not there is said the same, by the path as it was resolved.
  const nowhere = join(empty, "nowhere");
  const missing = await r.run("status", "--root", nowhere);
  assert.equal(missing.code, 1);
  assert.equal(missing.line.error, `there is no company here: ${nowhere} has no company/config/company.json. Run "foreman init" first`);
  assert.equal(existsSync(nowhere), false);

  // Help and version are asked for wherever a person is: no company is needed.
  assert.deepEqual([(await r.run("help", "--root", empty)).code, (await r.run("version", "--root", empty)).code], [0, 0]);
});

test("22. a command that runs as a child process: one line on stdout, and the process ends", async (t) => {
  const r = rig(t);
  // The shebang is the first line: a system that has it starts the file by its name.
  assert.equal(readFileSync(ENTRY, "utf8").split("\n")[0], "#!/usr/bin/env node");

  const version = await runNode([ENTRY, "version", "--root", r.root], { env: { FOREMAN_ROOT: "" } });
  assert.equal(version.code, 0, `the process ended with 0; stderr: ${version.err}`);
  assert.equal(version.err, "");
  assert.equal(version.out, `${JSON.stringify({ ok: true, name: NAME, version: VERSION })}\n`);

  const failed = await runNode([ENTRY, "job", "show", "j-nope", "--root", r.root], { env: { FOREMAN_ROOT: "" } });
  assert.equal(failed.code, 1);
  assert.equal(failed.err, "");
  assert.deepEqual(JSON.parse(failed.out), { ok: false, command: "job show", error: "no job j-nope" });

  // The working folder, with nothing said: the process stands in the company.
  const standing = await runNode([ENTRY, "status"], { cwd: r.root, env: { FOREMAN_ROOT: "" } });
  assert.equal(standing.code, 0, standing.err);
  assert.equal((JSON.parse(standing.out) as { running: boolean }).running, false);

  // What a process wrote is there for the next: the ledger is the one home of the company.
  const added = await runNode([ENTRY, "task", "add", "writer", "Write it from a process.", "--title", "From a process"], {
    env: { FOREMAN_ROOT: r.root },
  });
  assert.equal(added.code, 0, added.err);
  const id = (JSON.parse(added.out) as { job: { id: string } }).job.id;
  const shown = await r.run("job", "show", id);
  assert.equal((shown.line.job as { title: string }).title, "From a process");
  assert.equal(r.queue.get(id)?.status, "queued");
});

test("27. each of the five is given the root runCli resolved, absolute, with --root, with FOREMAN_ROOT and with neither of them", async (t) => {
  const r = rig(t);
  const wasCwd = process.cwd();
  r.wire();

  // Neither: the working folder is the company.
  delete process.env.FOREMAN_ROOT;
  r.enter();
  await five(r);
  givenRoot(r, 0);

  // The session, from a folder that is no company.
  process.env.FOREMAN_ROOT = r.root;
  process.chdir(wasCwd);
  let from = r.calls.length;
  await five(r);
  givenRoot(r, from);

  // The option, relative to the working folder; the session says nothing.
  delete process.env.FOREMAN_ROOT;
  process.chdir(dirname(r.root));
  from = r.calls.length;
  await five(r, "--root", basename(r.root));
  givenRoot(r, from);
});

test("27b. an extensions that resolves later is awaited: nothing is printed before it resolved", async (t) => {
  const r = rig(t);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const nothing = noModule();
  r.wire({
    extensions: async () => {
      await gate;
      return nothing;
    },
  });
  const out: string[] = [];
  const started = runCli(["settings"], r.deps, { out: (text) => void out.push(text), err: (text) => void assert.fail(`nothing is expected on stderr: ${text}`) });
  // Two turns of the event loop: a command that did not wait would have printed by now.
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(out, [], "nothing is on stdout while the wiring is awaited");
  release();
  assert.equal(await started, 0);
  assert.equal(out.length, 1);
  assert.equal((JSON.parse(out[0]) as { ok: boolean }).ok, true);
});

test("27c. after a command has returned its context is closed: the folder of the root can be removed", async (t) => {
  const r = rig(t);
  r.task();
  for (const argv of [["tick", "next", "--as", "ann"], ["tick", "done", "j-1", "--fail", "not now"], ["status"], ["settings"], ["timer", "list"], ["role", "list"]]) {
    assert.equal((await r.run(...argv)).code, 0);
  }
  // The test's own context goes first; then the folder is removed once, with no retry: on Windows a file that is still open refuses.
  closeCtx(r.world.ctx);
  rmSync(r.root, { recursive: true, force: true });
  assert.equal(existsSync(r.root), false);
});
