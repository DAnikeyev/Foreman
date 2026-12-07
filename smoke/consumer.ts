// The consumer stands for a user's project: a TypeScript file run directly by Node that imports the
// packed package, and beside it a copy of the example company. Everything here is satisfied by the
// installed tarball alone: the package by its name, the command line and the page from its dist/.
//
// The scenario, in order: a fresh copy of the example becomes a company; the server runs on it; a
// task of the researcher role is queued through the public API; the example's fake worker, one turn
// of the worker procedure through the installed command line, takes it, writes the report, and the
// company's validator accepts it; the attempt has its usage row; the installed command line answers
// `doctor` with one line of JSON. Then everything is stopped and removed, and the last line out is
// the report the smoke script reads: one JSON object with ok.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTask, openApp, startServe, usageRows } from "@danikeyev/foreman";
import type { Job } from "@danikeyev/foreman";

/** The installed package, from the only import a consumer may make: the package's own entry. */
const installed = resolve(fileURLToPath(import.meta.resolve("@danikeyev/foreman")), "..", "..");
/** The installed command line: what `foreman` is once the package is on the path. */
const cli = join(installed, "dist", "cli", "main.js");
/** The example, as the smoke script copied it beside this file. */
const example = join(dirname(fileURLToPath(import.meta.url)), "research-desk");

function fail(message: string): never {
  console.error(`consumer: ${message}`);
  process.exit(1);
}

function say(message: string): void {
  console.log(`consumer: ${message}`);
}

/** A copy of the example in a fresh temporary folder, empty of state, that asks no port of the machine. */
function makeCompany(): string {
  const root = join(mkdtempSync(join(tmpdir(), "foreman-example-")), "desk");
  cpSync(example, root, { recursive: true });
  for (const made of ["company/state", "company/reports", "company/runs"]) rmSync(join(root, made), { recursive: true, force: true });
  const file = join(root, "company", "config", "company.json");
  const config = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, `${JSON.stringify({ ...config, server: { port: 0 } }, null, 2)}\n`);
  return root;
}

async function main(): Promise<void> {
  const root = makeCompany();
  const app = await openApp(root);
  try {
    // The server runs, and the page it serves is the one the package shipped.
    const server = await startServe(app, { port: 0 });
    const health = await (await fetch(`${server.url}/api/health`)).json();
    if ((health as { ok?: unknown }).ok !== true) fail(`GET /api/health did not answer ok: ${JSON.stringify(health)}`);
    const page = await (await fetch(server.url)).text();
    if (!page.includes('name="foreman-token"')) fail("the page the server answered with is not the shipped one");
    say(`the server runs on ${server.url}, transport ${server.transport}`);

    // One task of the researcher role, queued the way an operator queues it.
    const task: Job = createTask(app.ctx, app.queue, {
      role: "researcher",
      title: "Write one report",
      task: "Write the day's report under company/reports/researcher, with a finding a line.",
      origin: "operator",
    });

    // The example's fake worker stands in for a coding agent: one turn of the worker procedure.
    const worker = join(example, "workers", "fake-worker.ts");
    const turn = spawnSync(process.execPath, [worker, "--entry", cli, "--root", root, "--as", "session"], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      shell: false,
    });
    if (turn.status !== 0) fail(`the fake worker's turn ended with ${turn.status}: ${turn.stdout} ${turn.stderr}`);
    const report = JSON.parse(turn.stdout.trim().split("\n").at(-1) ?? "") as { ok?: unknown; job?: unknown };
    if (report.ok !== true || report.job !== task.id) fail(`the turn did not take and report ${task.id}: ${turn.stdout}`);

    // The outcome: the job is done with the report code accepted, and the attempt has its usage row.
    const done = app.queue.get(task.id);
    if (done?.status !== "done" || done.result === null) fail(`${task.id} is ${done?.status ?? "gone"}, not done with a result`);
    if (!existsSync(join(root, ...done.result.file.split("/")))) fail(`the accepted report ${done.result.file} is not in the company`);
    const rows = usageRows(app.ctx, { jobId: task.id });
    if (rows.length !== 1 || rows[0].outcome !== "done" || rows[0].worker !== "session" || rows[0].endedAt === null) {
      fail(`the usage of ${task.id} is ${JSON.stringify(rows)}, not one done attempt by session`);
    }
    say(`${task.id} done: ${done.result.file} accepted by the validator, one usage row`);

    // The installed command line, asked the way an operator asks it: one line of JSON, ok.
    const doctor = spawnSync(process.execPath, [cli, "doctor", "--root", root], { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
    if (doctor.status !== 0) fail(`doctor exited with ${doctor.status}: ${doctor.stdout} ${doctor.stderr}`);
    const lines = doctor.stdout.trim().split("\n");
    if (lines.length !== 1 || (JSON.parse(lines[0]) as { ok?: unknown }).ok !== true) fail(`doctor printed ${JSON.stringify(doctor.stdout)}`);
    say(`doctor on the installed command line: ${lines[0]}`);

    await server.stop();
  } finally {
    await app.close();
  }
  rmSync(dirname(root), { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, company: "research-desk" }));
}

try {
  await main();
} catch (error) {
  process.exitCode = 1;
  console.error(`consumer: ${error instanceof Error ? error.stack : String(error)}`);
}
