// Through the command line as a process of the machine (docs/ARCHITECTURE.md, section 7.14, test 6):
// Node itself on `src/cli/main.ts`, one command a process, one line of JSON a command. A worker takes
// a job, the fake worker of the example writes what the prompt names, and code looks at it before the
// job is accepted. No app is opened in the process of the test and no server runs: the command line
// reads and writes the ledger on the clock of the machine, and a run queued here waits for a server.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job, Run, RunView } from "../../src/index.ts";
import { rig } from "./helpers/rig.ts";
import type { Line } from "./helpers/rig.ts";

const MINUTE = 60_000;
/** The name of the worker. */
const ANN = "ann";
/** What the validator of the researcher asks for, as its message names it. */
const NO_PART = 'the report has no "## Findings" part: add the heading, and one finding a line under it';

/** The day of a moment as a file name of the example writes it: from the calendar of the machine's zone. */
function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The one line a command printed, as JSON, with the code it ended with: one line on stdout and nothing else (section 6.18). */
function said(line: Line, code: 0 | 1, command: string): Record<string, unknown> {
  const diagnostics = [line.out.trim(), line.err.trim()].filter((one) => one !== "").join(" | ");
  assert.equal(line.code, code, `${command} ends with ${code}. It printed: ${diagnostics}`);
  const lines = line.out.split("\n").filter((text) => text.trim() !== "");
  assert.equal(lines.length, 1, `${command} prints one line on stdout, and nothing else: ${line.out}`);
  const parsed = JSON.parse(lines[0] ?? "") as unknown;
  assert.ok(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed), `${command} prints a JSON object: ${lines[0]}`);
  return parsed as Record<string, unknown>;
}

test("6. through the command line as a child process: task add, tick next --as ann, the fake worker's report, tick done --ok, and job show says done", async (t) => {
  const r = rig(t, { machine: true });
  const cli = async (args: string[], code: 0 | 1 = 0): Promise<Record<string, unknown>> => said(await r.cli(args), code, args.join(" "));
  const roles = (JSON.parse(r.read("company/config/roles.json")) as { roles: { id: string; defaultTask: string[] }[] }).roles;
  const defaults = Object.fromEntries(roles.map((role) => [role.id, role.defaultTask]));

  // Both roles are the company's, with a schedule each that is off until the operator turns it on. The routine is the kernel's own timer.
  assert.deepEqual(
    ((await cli(["role", "list"])).roles as { id: string }[]).map((role) => role.id).sort(),
    ["researcher", "reviewer"],
  );
  assert.deepEqual(
    ((await cli(["timer", "list"])).timers as { id: string; enabled: boolean }[]).map((timer) => [timer.id, timer.enabled]),
    [
      ["role:researcher", false],
      ["role:reviewer", false],
      ["routine", false],
    ],
  );

  // The operator queues a task of the researcher: the default task of the role, and a prompt that is whole in the answer.
  const added = await cli(["task", "add", "researcher"]);
  assert.equal(added.ok, true);
  const job = added.job as Job;
  assert.deepEqual([job.kind, job.role, job.status, job.origin, job.attempts, job.maxAttempts, job.task], ["task", "researcher", "queued", "operator", 0, 3, defaults.researcher]);
  const prompt = job.prompt as string;
  assert.equal(job.promptChars, prompt.length);
  assert.ok(prompt.length < 16_000, "the prompt is bounded (section 6.6)");
  for (const part of [
    `# Task ${job.id}: `,
    "## The task",
    "## What to read",
    "## The exact files to write. No others.",
    "## Rules",
    "## The exact commands to run, in order",
    "## How to report",
    "- Your charter. Read it first; it holds the rules of your role: company/roles/researcher/charter.md",
    "- Your standing instructions, which stand over the task where the two differ: company/config/instructions.md",
    `tick done ${job.id} --ok `,
  ]) {
    assert.ok(prompt.includes(part), `the prompt says: ${part}`);
  }
  assert.ok(prompt.includes('Authority: this job does not say "apply".'), "a task that lacks the word changes nothing but its report");
  assert.equal(job.writes.length, 1);
  const file = job.writes[0] as string;
  assert.equal(file, `company/reports/researcher/${localDay(Date.now())}-${job.id}.md`);

  // A worker named ann takes it: leased for thirty minutes, and this is its first of three attempts.
  const before = Date.now();
  const took = await cli(["tick", "next", "--as", ANN]);
  const after = Date.now();
  const held = took.job as Job;
  assert.equal(held.id, job.id, "the job the operator queued");
  assert.deepEqual([held.status, held.leasedBy, held.attempts, held.prompt], ["leased", ANN, 1, prompt]);
  // The lease was taken between the two readings of the machine's clock: it runs thirty minutes from the moment of the lease, and not a moment less.
  const lease = Date.parse(held.leaseUntil as string) - before;
  assert.ok(lease >= 30 * MINUTE && lease <= 30 * MINUTE + (after - before), `the lease runs for thirty minutes: ${lease} ms`);

  // Code looks at the report before the job is accepted. One without `## Findings` is refused, the error names the file and what to fix, and the job stays with the worker.
  r.write(file, "# A report\n\nNothing was found today.\n");
  assert.deepEqual(await cli(["tick", "done", job.id, "--ok", file], 1), { ok: false, command: "tick done", error: `${job.id} is not accepted: ${file}: ${NO_PART}` });
  let shown = (await cli(["job", "show", job.id])).job as Job;
  assert.deepEqual([shown.status, shown.leasedBy, shown.attempts, shown.result], ["leased", ANN, 1, null], "the job is still with ann, on the same attempt");

  // The fake worker of the example does what the prompt says. With the prompt in a file, as a headless transport hands it over, it writes the report and says nothing.
  const promptFile = `company/state/prompts/${job.id}-1.txt`;
  r.write(promptFile, prompt);
  const program = await r.program(r.file(promptFile));
  assert.deepEqual([program.code, program.out, program.err], [0, "", ""], "the program of a transport prints nothing: the transport reports for it");
  assert.ok(r.read(file).includes("\n## Findings\n"), "the report has what the validator asks for");

  // The worker reports again with the file: accepted, with its weight.
  const done = await cli(["tick", "done", job.id, "--ok", file]);
  assert.equal(done.ok, true);
  assert.deepEqual([(done.job as Job).status, (done.job as Job).attempts, (done.job as Job).result], ["done", 1, { file, bytes: Buffer.byteLength(r.read(file)), todos: [] }]);

  // And `job show` says done.
  shown = (await cli(["job", "show", job.id])).job as Job;
  assert.deepEqual([shown.status, shown.leasedBy, typeof shown.doneAt], ["done", null, "string"]);

  // Nothing else is ready: the next worker is told so.
  assert.deepEqual(await cli(["tick", "next", "--as", "bob"]), { ok: true, none: true });

  // A worker that cannot do a job reports why. The job goes back into the queue for its second attempt, after a minute; nothing is handed to a worker before that.
  const second = (await cli(["task", "add", "reviewer"])).job as Job;
  assert.deepEqual([second.task, second.writes[0]], [defaults.reviewer, `company/reports/reviewer/${localDay(Date.now())}-${second.id}.json`]);
  const verdict = (await cli(["tick", "next", "--as", ANN])).job as Job;
  assert.equal(verdict.id, second.id);
  r.write(verdict.writes[0] as string, "maybe\n");
  const refused = await cli(["tick", "done", verdict.id, "--ok", verdict.writes[0] as string], 1);
  assert.equal(refused.command, "tick done");
  assert.match(String(refused.error), new RegExp(`^${verdict.id} is not accepted: ${verdict.writes[0]}: the verdict is not JSON \\([^\\r\\n]+\\): write a JSON object with "verdict" and "reasons"$`));
  const failed = await cli(["tick", "done", verdict.id, "--fail", "the verdict could not be written"]);
  const back = failed.job as Job;
  assert.deepEqual([back.status, back.attempts, back.maxAttempts, back.error, back.leasedBy], ["queued", 1, 3, "after 1 attempt: the verdict could not be written", null]);
  // The command ran between the two readings of the machine's clock, so the wait it left is a minute less what that took.
  const waits = Date.parse(back.availableAt as string) - Date.now();
  assert.ok(waits > MINUTE - 5_000 && waits <= MINUTE, `the first backoff is a minute: ${waits} ms`);
  assert.deepEqual(await cli(["tick", "next", "--as", ANN]), { ok: true, none: true });

  // A run queued with no server going waits: the command line only queues it, and a server takes it up (section 6.18). Its three stages stand pending, and no tick is made.
  const started = await cli(["run", "start", "--pipeline", "brief"]);
  const run = started.run as Run;
  assert.deepEqual([run.status, run.pipeline, run.origin], ["queued", "brief", "operator"]);
  assert.equal("stages" in run, false, "`run start` gives the run alone; `run show` gives it with its stages");
  let whole = (await cli(["run", "show", run.id])).run as RunView;
  assert.deepEqual(
    whole.stages.map((stage) => [stage.name, stage.kind, stage.status]),
    [
      ["draft", "job", "pending"],
      ["review", "job", "pending"],
      ["release", "operator", "pending"],
    ],
  );
  assert.deepEqual(await cli(["tick", "next", "--as", ANN]), { ok: true, none: true }, "no tick stands in the queue while no server takes the run up");
  const status = await cli(["status"]);
  assert.deepEqual([status.running, status.address, status.counts], [
    false,
    null,
    // The one job queued is the reviewer's task, waiting for its backoff: a run is counted apart, and it made no tick.
    { queued: 1, parked: 0, leased: 0, open: 0, runs: { queued: 1, running: 0, waiting: 0 } },
  ]);

  // Cancelled before any server saw it: the run is cancelled, and its stages skipped.
  assert.equal(((await cli(["run", "cancel", run.id])).run as Run).status, "cancelled");
  whole = (await cli(["run", "show", run.id])).run as RunView;
  assert.deepEqual([whole.status, whole.stages.map((stage) => stage.status)], ["cancelled", ["skipped", "skipped", "skipped"]]);
});
