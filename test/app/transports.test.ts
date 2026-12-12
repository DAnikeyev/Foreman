// Several transports under one server (§6.12, §7.13): the one in force and every one a role names
// are started, and no other; each leases by the roles it serves, with real children of the shared fake
// worker program; a roles.json that becomes wrong stops no work that goes on; `stop()` ends the
// children of each, and none is left; and a role that names a transport after the server started is
// said by health. No model is called.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeSettings, nextId, query } from "../../src/core/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import type { TransportState } from "../../src/transports/index.ts";
import { FAKE_WORKER, until } from "../core/helpers/world.ts";
import { alive } from "./helpers/proc.ts";
import { body, rig } from "./helpers/rig.ts";
import type { Rig, Served } from "./helpers/rig.ts";
import { ROLES, TRANSPORT } from "./helpers/company.ts";

const MINUTE = 60_000;
/** How long a test waits for the children of a server: by the clock of the machine. A look of a transport comes once a second. */
const PATIENCE = 20_000;
const BY_TIMER = PATIENCE + 1000;
/** What ends the attempt of a job the server stopped during (§6.12, steps 1 and 5). */
const STOPPED = "the server stopped during the job";

/** `transports.json` with three headless transports whose program is the fake worker: the one a test puts in force, the one the editor names, and one no role names. `sleep` is how long each child waits first; `exit` the code it ends with. */
const transports = (sleep: number, exit = 0): Record<string, unknown> => ({
  transports: Object.fromEntries(
    [TRANSPORT, "second-cli", "unused-cli"].map((id) => [
      id,
      { title: id, command: ["{node}", FAKE_WORKER, "--prompt-file", "{promptFile}", "--sleep", String(sleep)], ...(exit === 0 ? {} : { env: { FAKE_WORKER_EXIT: String(exit) } }) },
    ]),
  ),
});
/** The two roles of the company: the writer names no transport, and the editor names "second-cli". */
const NAMED: Record<string, unknown> = { roles: [{ ...ROLES.roles[0] }, { ...ROLES.roles[1], transport: "second-cli" }] };

/** What a test reads of `/api/health`: the codes of the findings, the fix of each, and the transports with the roles they serve. */
interface Health {
  findings: { code: string; fix: string }[];
  transports: { id: string; inForce: boolean; roles: string[]; lastExit: { code: number | null } | null }[];
}
/** A transport as the tests compare it: its id, whether it is in force, and the roles it serves. */
type Said = [string, boolean, string[]];
const healthOf = async (served: Served): Promise<Health> => body(await served.get("/api/health"));
const statesOf = async (served: Served): Promise<TransportState[]> => body<{ transports: TransportState[] }>(await served.get("/api/state")).transports;
const said = (health: Health): Said[] => health.transports.map((one) => [one.id, one.inForce, one.roles]);
const codes = (health: Health): string[] => health.findings.map((one) => one.code);
/** The rows of the attempts of a job. */
const attempts = (r: Rig, id: string): Record<string, unknown>[] => query(r.world.ctx.ledger, "SELECT attempt, worker, outcome, error FROM job_attempts WHERE jobId = ? ORDER BY attempt", [id]);

/** Serves the company with the fake transport in force. */
async function withTheFakeInForce(r: Rig): Promise<Served> {
  const app = await r.open();
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: TRANSPORT });
  return r.serve({ app });
}

test("each transport leases the jobs of the roles it serves: the one in force those of a role that names none, and one that is not in force those of the role that names it; health and the page list both, and no other", { timeout: PATIENCE }, async (t) => {
  const r = rig(t, { world: { transports: transports(0), roles: NAMED } });
  const served = await withTheFakeInForce(r);
  assert.equal(served.handle.transport, TRANSPORT);
  const posted = async (role: string): Promise<Job> => body<{ job: Job }>(await served.post("/api/tasks", { role, task: "Write the draft." })).job;
  const writers = [await posted("writer"), await posted("writer")];
  const editors = [await posted("editor"), await posted("editor")];
  await until(() => [...writers, ...editors].every((job) => served.app.queue.get(job.id)?.status === "done"), "every job to be done by a child", PATIENCE);
  assert.deepEqual(
    [...writers, ...editors].map((job) => [job.role, attempts(r, job.id)[0]?.worker, attempts(r, job.id)[0]?.outcome]),
    [["writer", TRANSPORT, "done"], ["writer", TRANSPORT, "done"], ["editor", "second-cli", "done"], ["editor", "second-cli", "done"]],
  );

  // Health lists each with the roles it serves, the one in force first, and how its last child ended; the third transport of the file is started by nobody.
  const health = await healthOf(served);
  assert.deepEqual([codes(health), said(health), health.transports.map((one) => one.lastExit?.code)], [
    ["role.no-validator"],
    [[TRANSPORT, true, ["writer"]], ["second-cli", false, ["editor"]]],
    [0, 0],
  ]);
  assert.deepEqual((await statesOf(served)).map((one) => [one.id, one.running.length, one.lastExit?.code]), [[TRANSPORT, 0, 0], ["second-cli", 0, 0]]);
  await served.handle.stop();
});

test("a roles.json that becomes wrong while the server runs stops no work that goes on: the transports lease by the roles as the file could last be read, and health says what is wrong with the file, and nothing of a transport nobody started", { timeout: BY_TIMER }, async (t) => {
  // The program of each transport ends with 1: an attempt of the editor's task fails, and the task waits in a backoff.
  const r = rig(t, { world: { transports: transports(0, 1), roles: NAMED } });
  const served = await withTheFakeInForce(r);
  const editor = body<{ job: Job }>(await served.post("/api/tasks", { role: "editor", task: "Write the draft." })).job;
  // Leased is `attempts` 1 already: what is waited for is the failure, which puts the task back with an end to its backoff.
  await until(() => served.app.queue.get(editor.id)?.status === "queued", "the first attempt to be made, and to fail", PATIENCE);
  assert.deepEqual(
    [served.app.queue.get(editor.id)?.attempts, served.app.queue.get(editor.id)?.availableAt],
    [1, new Date(r.world.clock.now() + MINUTE).toISOString()],
  );

  // The file becomes wrong, and the backoff ends. No change of the queue wakes the transport: its timer brings the next look.
  r.write("company/config/roles.json", JSON.stringify({ roles: [{ ...ROLES.roles[0], purpose: undefined }, ROLES.roles[1]] }));
  r.world.clock.advance(MINUTE);
  await until(
    () => served.app.queue.get(editor.id)?.attempts === 2 && served.app.queue.get(editor.id)?.status === "queued",
    "the editor's task to be taken again, by the transport the editor named as the file last said, and to fail again",
    BY_TIMER,
  );
  assert.deepEqual(attempts(r, editor.id).map((row) => [row.attempt, row.worker, row.outcome]), [[1, "second-cli", "failed"], [2, "second-cli", "failed"]]);
  // The fault is the file's, said once, and the failed exits as ever. Of roles that cannot be read nothing is said: no role is named for a missing validator, which roles each transport serves is not guessed, and no transport is looked for that nobody started.
  const health = await healthOf(served);
  assert.deepEqual([codes(health), said(health)], [["config.invalid", "transport.failed"], [[TRANSPORT, true, []], ["second-cli", false, []]]]);
  await served.handle.stop();
});

test("the server starts the one in force and every transport a role names, and no other: what an earlier process left is ended by each of those, and left by the rest", async (t) => {
  const r = rig(t, { world: { transports: transports(0), roles: NAMED } });
  const app = await r.open();
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: TRANSPORT });
  // What an earlier process left: a job with each transport of the file, and one with a session.
  const left = (worker: string): Job => {
    const id = nextId(app.ctx, "job");
    app.queue.enqueue({ id, kind: "task", role: "writer", title: `Left with ${worker}`, prompt: "Write the report.", task: ["Write the report."], writes: [{ path: `company/reports/writer/left-${id}.md`, shape: "The report" }], origin: "operator" });
    return app.queue.lease(id, worker);
  };
  const byForce = left(TRANSPORT);
  const byNamed = left("second-cli");
  const byUnused = left("unused-cli");
  const bySession = left("ann");
  const served = await r.serve({ app });

  const state = (job: Job): (string | null | undefined)[] => [app.queue.get(job.id)?.status, app.queue.get(job.id)?.error];
  assert.deepEqual([state(byForce), state(byNamed)], [["queued", `after 1 attempt: ${STOPPED}`], ["queued", `after 1 attempt: ${STOPPED}`]], "ended by the transport started under that id, before it leased anything");
  assert.deepEqual(
    [...attempts(r, byForce.id), ...attempts(r, byNamed.id)].map((row) => [row.worker, row.outcome, row.error]),
    [[TRANSPORT, "failed", STOPPED], ["second-cli", "failed", STOPPED]],
  );
  assert.deepEqual([state(byUnused), state(bySession)], [["leased", null], ["leased", null]], "a transport that was not started ends nothing, and a session's lease is its own");
  assert.deepEqual([app.queue.get(byUnused.id)?.leasedBy, app.queue.get(bySession.id)?.leasedBy, said(await healthOf(served))], ["unused-cli", "ann", [[TRANSPORT, true, ["writer"]], ["second-cli", false, ["editor"]]]]);
  await served.handle.stop();
});

test("stop() stops each transport, and none of their children is left: a child of each was under way, and both attempts ended with the stop", { timeout: PATIENCE }, async (t) => {
  const r = rig(t, { world: { transports: transports(30_000), roles: NAMED } });
  const served = await withTheFakeInForce(r);
  const posted = async (role: string): Promise<Job> => body<{ job: Job }>(await served.post("/api/tasks", { role, task: "Write the draft." })).job;
  const writer = await posted("writer");
  const editor = await posted("editor");
  // Both are under way: a slow child of each transport runs.
  await until(async () => (await statesOf(served)).every((one) => one.running.length === 1), "a child of each transport to run", PATIENCE);
  const running = await statesOf(served);
  const pids = running.map((one) => one.running[0]?.pid ?? 0);
  assert.deepEqual([running.map((one) => [one.id, one.running[0]?.jobId]), pids.every((pid) => alive(pid))], [[[TRANSPORT, writer.id], ["second-cli", editor.id]], true]);

  await served.handle.stop();
  assert.equal(pids.some((pid) => alive(pid)), false, "no child is left: the stop waited for the exit of each");
  assert.deepEqual([writer, editor].map((job) => [served.app.queue.get(job.id)?.status, served.app.queue.get(job.id)?.error]), [["queued", `after 1 attempt: ${STOPPED}`], ["queued", `after 1 attempt: ${STOPPED}`]]);
  assert.deepEqual([...attempts(r, writer.id), ...attempts(r, editor.id)].map((row) => [row.worker, row.outcome, row.error]), [[TRANSPORT, "failed", STOPPED], ["second-cli", "failed", STOPPED]]);
});

test("a role that names a transport after the server started: transport.unstarted says so, with the restart as its fix; the next start starts it", async (t) => {
  const r = rig(t, { world: { transports: transports(0) } });
  const served = await r.serve();
  assert.deepEqual(codes(await healthOf(served)), ["role.no-validator"]);

  // The editor comes to name a transport while the server runs: nothing started it, so nothing would lease the editor's jobs.
  r.write("company/config/roles.json", JSON.stringify(NAMED));
  const health = await healthOf(served);
  assert.deepEqual([codes(health), health.findings[0]?.fix, said(health)], [
    ["transport.unstarted", "role.no-validator"],
    "Restart the server: foreman stop, then foreman start",
    [["bridge", true, ["writer"]]],
  ]);
  await served.handle.stop();

  // The bridge in force, and with it the transport the editor names.
  const again = await r.serve();
  assert.deepEqual([codes(await healthOf(again)), said(await healthOf(again))], [["role.no-validator"], [["bridge", true, ["writer"]], ["second-cli", false, ["editor"]]]]);
  await again.handle.stop();
});
