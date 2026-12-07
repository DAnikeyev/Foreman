// What shows only with more than one process on one ledger: two sweeps that come at one moment open one
// to-do, and a process that began the sweeps and ended without stopping them ends by itself. Every child
// is Node itself, with no window and no shell, on the folder of the test's world and on its clock.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { iso, recentEvents } from "../../src/core/index.ts";
import { runNode, until } from "../core/helpers/world.ts";
import type { RunResult } from "../core/helpers/world.ts";
import { IDLE, MINUTE, rig } from "./helpers/rig.ts";

const CORE = new URL("../../src/core/index.ts", import.meta.url).href;
const JOBS = new URL("../../src/jobs/index.ts", import.meta.url).href;
const HEALTH = new URL("../../src/health/index.ts", import.meta.url).href;

/** What every child begins with: the company of the test's world, a queue and a sweep on it, and the clock of that world. */
const OPEN = `
const { closeCtx, openCtx } = await import(process.env.FOREMAN_TEST_CORE);
const { createQueue } = await import(process.env.FOREMAN_TEST_JOBS);
const { createHealthSweep } = await import(process.env.FOREMAN_TEST_HEALTH);
const ctx = openCtx(process.env.FOREMAN_TEST_ROOT, { clock: () => Number(process.env.FOREMAN_TEST_NOW) });
const queue = createQueue(ctx);
const sweep = createHealthSweep(ctx, queue, { idleMinutes: () => 30 });
const answer = (value) => {
  closeCtx(ctx);
  process.stdout.write(JSON.stringify(value) + "\\n");
};
`;

/** What a sweep answers with: the to-do it opened, or found, and null when it opened none. */
const FOUND = `
const todo = sweep.sweep();
answer({ id: todo === undefined ? null : todo.id, createdAt: todo === undefined ? null : todo.createdAt, parentId: todo === undefined ? null : todo.parentId });
`;

/** A sweep that says it is there and waits for a file that says "go": two of them sweep at one moment. */
const RACER = `${OPEN}
const { existsSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = process.env.FOREMAN_TEST_DIR;
writeFileSync(join(dir, "ready." + process.env.FOREMAN_TEST_NAME), "");
const go = join(dir, "go");
const gate = new Int32Array(new SharedArrayBuffer(4));
const deadline = performance.now() + 20000;
while (!existsSync(go)) {
  if (performance.now() > deadline) throw new Error("nothing said go in 20 s");
  Atomics.wait(gate, 0, 0, 1);
}
${FOUND}`;

/** One sweep, as a server makes at its start. */
const SWEEPER = `${OPEN}${FOUND}`;

/** A process that begins the sweeps and ends without stopping them. */
const LOOKER = `${OPEN}
sweep.start(600000);
answer({});
`;

interface Env {
  root: string;
  now: number;
  dir: string;
  name: string;
}

const envOf = (env: Env): Record<string, string> => ({
  FOREMAN_TEST_CORE: CORE,
  FOREMAN_TEST_JOBS: JOBS,
  FOREMAN_TEST_HEALTH: HEALTH,
  FOREMAN_TEST_ROOT: env.root,
  FOREMAN_TEST_NOW: String(env.now),
  FOREMAN_TEST_DIR: env.dir,
  FOREMAN_TEST_NAME: env.name,
});

/** What a child answers with what it swept. */
interface Swept {
  id: string | null;
  createdAt: string | null;
  parentId: string | null;
}

/** What a child answered with: it ended well, said nothing on stderr, and gave one JSON line. */
function said(result: RunResult, name: string): unknown {
  assert.deepEqual([result.code, result.err], [0, ""], `${name}: ended well, and wrote nothing to stderr`);
  return JSON.parse(result.out);
}

/** Runs `code` in a process of its own on the world of the rig, at the moment `now` of the test's clock, and gives what it answered. */
async function inAnotherProcess(r: ReturnType<typeof rig>, code: string, now: number): Promise<unknown> {
  const exit = await runNode(["--input-type=module", "--eval", code], { cwd: r.world.root, env: envOf({ root: r.world.root, now, dir: r.world.root, name: "" }), timeoutMs: 25_000 });
  return said(exit, "the sweep of another process");
}

test("two sweeps in two processes at one moment open one to-do: the key is in the ledger, and in neither process", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.world.clock.advance(IDLE * MINUTE);
  const now = r.world.clock.now();
  const dir = join(r.world.root, "race");
  mkdirSync(dir);
  const names = ["a", "b"];
  const children = names.map((name) => runNode(["--input-type=module", "--eval", RACER], { cwd: r.world.root, env: envOf({ root: r.world.root, now, dir, name }), timeoutMs: 25_000 }));
  let exited: PromiseSettledResult<RunResult>[] = [];
  try {
    // Both opened the ledger before anything was swept: the opening takes the write lock for a moment too.
    await until(() => existsSync(join(dir, "ready.a")) && existsSync(join(dir, "ready.b")), "both processes to have opened the ledger", 20_000);
    writeFileSync(join(dir, "go"), "");
  } finally {
    // Wherever this stopped, the children are waited for before the folder of the world is removed: Windows removes no file a process still holds.
    exited = await Promise.allSettled(children);
  }
  const answers = exited.map((one, index) => {
    // The assertion narrows the settled result to the one that ran.
    assert.equal(one.status, "fulfilled", `the process ${names[index]} ran`);
    return said(one.value, `the sweep of the process ${names[index]}`) as Swept;
  });
  assert.ok(answers[0].id !== null && answers[1].id !== null, "each sweep gives the to-do: the one that came second found the one the first opened");
  assert.deepEqual(answers[1], answers[0]);
  assert.deepEqual([answers[0].createdAt, r.todos().length, r.todos()[0]?.parentId, r.todos()[0]?.onceKey], [iso(now), 1, job.id, `nobody-came:${job.id}`]);
  assert.equal(recentEvents(r.world.ctx.ledger, 500).filter((one) => one.kind === "job.opened").length, 1);
  assert.equal(r.queue.get(job.id)?.status, "queued", "the job itself waits on: a to-do is opened for it, and nobody leases it");
});

test("a sweep in another process ends the leases that ran out and opens the to-do, on the clock of the test", async (t) => {
  const r = rig(t);
  r.task();
  const held = r.task();
  r.queue.lease(held.id, "ann");
  const now = r.t0 + 31 * MINUTE;
  const answer = (await inAnotherProcess(r, SWEEPER, now)) as Swept;
  const after = r.queue.get(held.id);
  assert.deepEqual([after?.status, after?.attempts, after?.availableAt, after?.error], ["queued", 1, iso(now + MINUTE), "after 1 attempt: the lease ran out"]);
  assert.deepEqual(
    r.attempts().map((row) => [row.worker, row.outcome, row.startedAt, row.endedAt]),
    [["ann", "lease-expired", iso(r.t0), iso(r.t0 + 30 * MINUTE)]],
  );
  assert.deepEqual([answer.id === null, answer.parentId, r.todos().length], [false, "j-1", 1]);
});

test("a process that began the sweeps and ended without stopping them ends by itself", async (t) => {
  const r = rig(t);
  // A sweep ten minutes away: a process held by it would outlive the wait of the helper, and be stopped.
  assert.deepEqual(await inAnotherProcess(r, LOOKER, r.t0), {}, "the sweeps never hold a process up");
});
