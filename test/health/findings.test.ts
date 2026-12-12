// The findings as one document (§6.20): their order, one finding a code naming the oldest, the findings
// of the checks of the modules, and the status of the whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ConfigError, iso } from "../../src/core/index.ts";
import { HEALTH_CODES } from "../../src/health/index.ts";
import type { Health, HealthCheck, HealthInput } from "../../src/health/index.ts";
import type { JobStatus } from "../../src/jobs/index.ts";
import { deadPid } from "../core/helpers/world.ts";
import { codes, failForGood, MINUTE, rig, role, SECOND } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

/**
 * A company where everything is wrong at once, and twice under every code where two things can be: what
 * the order of §6.20 is read on. The editor names a transport that the server did not start. The ledger is left 43 min and 1 s after the first job was queued.
 */
function everythingWrong(t: TestContext): Rig {
  const r = rig(t, { world: { roles: { roles: [role("researcher"), { ...role("editor"), transport: "review-cli" }] } } });
  // Queued at one moment: j-1 waits for a worker, j-3 loses its lease, and j-4 fails for good.
  r.task();
  const stuck = r.task();
  const lost = r.task();
  // At t0: the lease runs out at t0 + 30 min.
  r.queue.lease(lost.id, "cy");
  // Two tasks fail for good, the second beginning six minutes after the first: the clock is at t0 + 12 min.
  failForGood(r, r.task());
  failForGood(r, r.task());
  // Ready since t0 + 12 min, and so younger than j-1.
  r.task();
  // At t0 + 12 min: the lease runs out at t0 + 42 min.
  r.queue.lease(stuck.id, "ben");
  r.run("r-1", { createdAt: r.t0, owner: null });
  r.run("r-2", { createdAt: r.t0 + 1, owner: deadPid(), heartbeatAt: r.t0 });
  r.run("r-3", { status: "waiting", createdAt: r.t0 + 2, startedAt: r.t0 + 2 });
  r.stage("r-3", "release", { status: "waiting", kind: "operator", startedAt: r.t0 + 2 });
  r.run("r-4", { status: "failed", createdAt: r.t0 + 3, error: "job j-9 failed: after 3 attempts: the draft is not there" });
  r.stage("r-4", "draft", { position: 0, status: "done" });
  r.stage("r-4", "review", { position: 1, status: "failed" });
  r.timer("nightly", { lastError: "the day is not there", lastFiredAt: r.t0 - 60 * MINUTE });
  r.timer("weekly", { lastError: "the week is not there", lastFiredAt: r.t0 - MINUTE });
  r.todo();
  r.todo();
  // The lease of j-3 ran out at t0 + 30 min and a sweep ended it; the one of j-2 ran out a minute ago, and nobody did.
  r.world.clock.advance(19 * MINUTE);
  r.queue.expire();
  r.world.clock.advance(12 * MINUTE + SECOND);
  return r;
}

/** What health is given of such a company. The state of the transport, the transports the server runs and the id in force are given apart, to bring every code into one document. */
function inputOf(r: Rig): Partial<HealthInput> {
  const now = r.world.clock.now();
  return {
    transportId: "old-one",
    registeredTransports: ["bridge"],
    transport: { id: "old-one", lastExit: { jobId: "j-1", code: 3, at: iso(now - MINUTE), tail: "Error: the folder of the sources is missing" }, lastError: null },
    transports: [{ id: "old-one", lastExit: { jobId: "j-1", code: 3, at: iso(now - MINUTE), tail: "Error: the folder of the sources is missing" }, lastError: null }],
    configs: [
      {
        file: "company/config/pipeline.json",
        read: () => {
          throw new ConfigError("company/config/pipeline.json: pipelines[0].id is needed");
        },
      },
    ],
  };
}

/** No code the table keeps for the doctor is ever in what `assessHealth` makes. */
function noDoctorCode(health: Health): void {
  const kept = HEALTH_CODES.filter((one) => one.doctorOnly).map((one) => one.code);
  assert.deepEqual(codes(health).filter((code) => kept.includes(code)), []);
}

test("16. the order: the problems, the warnings, the informations; a code at most once, naming the oldest", (t) => {
  const r = everythingWrong(t);
  const now = r.world.clock.now();
  const health = r.assess(inputOf(r));
  const expected = [
    ["config.invalid", "problem", "company/config/pipeline.json: pipelines[0].id is needed", "Fix the file the message names."],
    ["transport.unknown", "problem", 'The transport "old-one" is not registered; the registered ones are bridge.', `foreman settings set transport '{"id":"bridge"}'`],
    [
      "transport.unstarted",
      "problem",
      'Role editor names the transport "review-cli", which the server did not start: the transports a role names are read when the server starts.',
      "Restart the server: foreman stop, then foreman start",
    ],
    ["worker.absent", "problem", `No worker has come for 43 min: j-1 (Job 1) has waited since ${iso(r.t0)}.`, "Start a worker: foreman worker --as <your worker name>"],
    ["job.stuck", "problem", `j-2 is with ben but its lease ran out at ${iso(r.t0 + 42 * MINUTE)}: nothing sweeps the queue.`, "Start the server: foreman start"],
    ["run.ownerless", "problem", "Run r-1 is marked running but its owner is gone (pid none, last heartbeat never).", "Start the server and it resumes: foreman start"],
    ["worker.overdue", "warning", "The oldest ready job j-1 has waited 43 min; the last worker visit was never.", "Start a worker: foreman worker --as <your worker name>"],
    ["job.lease-lost", "warning", "j-3 (Job 3) lost its lease: cy took it and did not report in 30 min.", "Read the job in the drawer: cy may have died."],
    ["job.failed", "warning", "j-4 (Job 4) failed after 3 attempts: after 3 attempts: could not write the report.", "Read it in the drawer, then: foreman job retry j-4"],
    ["run.failed", "warning", "Run r-4 failed at stage review: job j-9 failed: after 3 attempts: the draft is not there.", "foreman run retry r-4"],
    ["timer.error", "warning", `Timer nightly failed at ${iso(r.t0 - 60 * MINUTE)}: the day is not there.`, "Fix the cause, then: foreman timer fire nightly"],
    ["transport.failed", "warning", `The worker program "old-one" exited with code 3 at ${iso(now - MINUTE)}: Error: the folder of the sources is missing.`, "Run its command by hand from the root."],
    ["run.waiting", "info", `Run r-3 waits for you at stage release since ${iso(r.t0 + 2)}.`, "foreman run continue r-3, or foreman run reject r-3"],
    ["todo.open", "info", `2 to-do(s) wait for you; the oldest since ${iso(r.t0 + 12 * MINUTE)}.`, "Open the page, or: foreman job list --kind todo"],
    ["role.no-validator", "info", 'Role researcher has no validator of its own: only "the file exists and is not empty" is checked.', "Register one in a company module."],
  ].map(([code, severity, message, fix]) => ({ code, severity, message, fix }));
  assert.deepEqual(health.findings, expected);
  assert.equal(health.status, "problem");
  // The transports the server is said to run, with the roles each serves: the researcher names none, so the one in force serves it; the editor names one that does not run.
  assert.deepEqual(health.transports, [{ id: "old-one", lastExit: { jobId: "j-1", code: 3, at: iso(now - MINUTE), tail: "Error: the folder of the sources is missing" }, lastError: null, inForce: true, roles: ["researcher"] }]);

  // What the ledger holds: three ready (j-3 came back from its backoff), and the oldest of them is named; the first of two failed; and so on.
  const ids = (status: JobStatus): string[] => r.queue.list({ status }).map((job) => job.id).sort();
  assert.deepEqual([ids("queued"), ids("leased"), ids("failed")], [["j-1", "j-3", "j-6"], ["j-2"], ["j-4", "j-5"]]);
  assert.deepEqual(health.queue, { ready: 3, leased: 1, parked: 0, oldestReady: { id: "j-1", title: "Job 1", waitedMinutes: 43 } });
  assert.deepEqual([health.runs, health.timers], [{ queued: 0, running: 2, waiting: 1 }, { due: 0, errored: 2 }]);

  // The order is the table's: every code the doctor does not keep for itself, and none other; each with the severity of its code.
  assert.deepEqual(codes(health), HEALTH_CODES.filter((one) => !one.doctorOnly).map((one) => one.code));
  for (const one of health.findings) assert.equal(one.severity, HEALTH_CODES.find((row) => row.code === one.code)?.severity);
  noDoctorCode(health);
});

test("17. a finding of a module's check comes last, with the severity of the check", (t) => {
  const r = rig(t);
  r.task();
  r.world.clock.advance(30 * MINUTE);
  r.todo();
  const seen: unknown[] = [];
  const checks: HealthCheck[] = [
    {
      code: "desk.sources",
      severity: "problem",
      run: (ctx) => {
        seen.push(ctx);
        return [
          { message: "No source is named.", fix: "Name one source in the settings of the desk." },
          { message: "The folder of the sources is not there.", fix: "Make the folder under the root." },
        ];
      },
    },
    { code: "desk.quota", severity: "warning", run: () => [] },
    { code: "desk.notes", severity: "info", run: () => [{ message: "Three notes are unread.", fix: "Read them." }] },
  ];
  const health = r.assess({}, checks);
  assert.deepEqual(codes(health), ["worker.absent", "worker.overdue", "todo.open", "desk.sources", "desk.sources", "desk.notes"]);
  assert.deepEqual(health.findings.slice(3), [
    { code: "desk.sources", severity: "problem", message: "No source is named.", fix: "Name one source in the settings of the desk." },
    { code: "desk.sources", severity: "problem", message: "The folder of the sources is not there.", fix: "Make the folder under the root." },
    { code: "desk.notes", severity: "info", message: "Three notes are unread.", fix: "Read them." },
  ]);
  assert.deepEqual(seen, [r.world.ctx], "a check is given the context of the company, once, in the order of its registration");

  // A module's problem alone is the status of the whole; a check with nothing to say adds nothing.
  const check: HealthCheck = { code: "desk.sources", severity: "problem", run: () => [{ message: "No source is named.", fix: "Name one." }] };
  const alone = rig(t).assess({}, [check]);
  assert.deepEqual([alone.status, alone.findings], ["problem", [{ code: "desk.sources", severity: "problem", message: "No source is named.", fix: "Name one." }]]);
  assert.deepEqual(rig(t).assess({}, [{ ...check, run: () => [] }]).findings, []);
});

test("a check that throws, or that does not answer as a check must, is one finding of its own code; the checks after it still run", (t) => {
  // A module is not typed by the kernel while it runs: a check may answer anything.
  const answers = (answer: unknown): HealthCheck["run"] => () => answer as never;
  const checks: HealthCheck[] = [
    {
      code: "desk.folder",
      severity: "warning",
      run: () => {
        throw new Error("EACCES: the folder is not to be read");
      },
    },
    {
      code: "desk.plain",
      severity: "warning",
      run: () => {
        throw "the disk is full";
      },
    },
    { code: "desk.text", severity: "info", run: answers("all is well") },
    { code: "desk.half", severity: "info", run: answers([{ message: "A finding that says what to do", fix: "Do it." }, { message: "A finding without a fix", fix: " " }]) },
    { code: "desk.after", severity: "info", run: () => [{ message: "The checks after a broken one ran.", fix: "Nothing to do." }] },
  ];
  const health = rig(t).assess({}, checks);
  const broken = (code: string, severity: string, what: string) => ({
    code,
    severity,
    message: `The health check "${code}" did not answer as a check must: ${what}.`,
    fix: `Fix the check "${code}" in the module that registered it.`,
  });
  const notAList = "it gave something else than a list of { message, fix }";
  assert.deepEqual(health.findings, [
    broken("desk.folder", "warning", "EACCES: the folder is not to be read"),
    broken("desk.plain", "warning", "the disk is full"),
    broken("desk.text", "info", notAList),
    broken("desk.half", "info", notAList),
    { code: "desk.after", severity: "info", message: "The checks after a broken one ran.", fix: "Nothing to do." },
  ]);
  assert.equal(health.status, "warning", "the warning of the two that broke is the status: the one finding that says what to do is not kept from a broken answer");
});

test("19. status is problem with a problem and a warning, warning with a warning alone, ok with an information alone", (t) => {
  const both = rig(t);
  both.task();
  both.world.clock.advance(30 * MINUTE);
  const problems = both.assess();
  assert.deepEqual([problems.status, codes(problems)], ["problem", ["worker.absent", "worker.overdue"]]);
  const warning = rig(t);
  warning.task();
  warning.world.clock.advance(15 * MINUTE);
  const warned = warning.assess();
  assert.deepEqual([warned.status, codes(warned)], ["warning", ["worker.overdue"]]);
  const info = rig(t);
  info.todo();
  const told = info.assess();
  assert.deepEqual([told.status, codes(told)], ["ok", ["todo.open"]]);
  assert.equal(rig(t).assess().status, "ok");
  noDoctorCode(problems);
  noDoctorCode(told);
});
