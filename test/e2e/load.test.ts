// The example loads (docs/ARCHITECTURE.md, section 7.14), and it is what its README says it
// is. A copy of it opens as a company, serves its page, and the doctor finds nothing wrong: both
// roles have a validator of their own, every config file reads clean, and no port of the machine is
// asked. And what the repository holds under examples/ is the layout of section 6.22 and nothing
// more: no ledger, no report, no file a run made.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { createRoles, KERNEL_MODULES, loadCompany, loadPipelines, loadTransports } from "../../src/index.ts";
import type { Health, StateDocument } from "../../src/index.ts";
import { body, companyOfCopy, EXAMPLE, FILES, filesOfExample, rig } from "./helpers/rig.ts";
import { KERNEL_CARDS } from "./helpers/page.ts";

/** The fields of every config file as section 6.5 names them: what the README of the example must say of each. */
const FIELDS: Record<string, readonly string[]> = {
  "company.json": ["name", "tokenHeader", "ids", "run", "job", "cli", "commands", "worker", "next", "done", "fail", "delegate", "server", "port", "paths", "state", "instructions", "automation", "limits", "promptChars", "taskChars", "reportBytes", "bodyBytes", "modules", "routine", "pipeline"],
  "roles.json": ["roles", "id", "name", "purpose", "charter", "defaultTask", "writes", "path", "shape", "commands", "rules", "manages", "scheduleDefault", "kind", "everyMinutes", "time", "weekday", "at", "<day>", "<job>", "<role>", "<run>"],
  "pipeline.json": ["pipelines", "id", "title", "stages", "name", "kind", "role", "authority", "task", "reads", "notReads", "writes", "commands", "rules", "uses", "limitMinutes"],
  "transports.json": ["transports", "title", "command", "concurrency", "cwd", "env", "{node}", "{root}", "{promptFile}", "{prompt}", "{job}"],
  "instructions.md": [],
};

/** A text as a regular expression that matches that text and nothing else. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("the example in the repository is the layout of section 6.22, and nothing more: no state, no report, no file a run made", () => {
  assert.deepEqual(filesOfExample(), [...FILES].sort(), "every file the layout names is there, and no other");
  // What a run or a role writes is this machine's, and is never committed: the .gitignore of the example refuses the three folders.
  for (const folder of ["company/state", "company/reports", "company/runs"]) assert.equal(existsSync(join(EXAMPLE, ...folder.split("/"))), false, `${folder} is not in the repository`);
  const ignored = readFileSync(join(EXAMPLE, ".gitignore"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !line.startsWith("#"));
  assert.deepEqual(ignored, ["company/state/", "company/reports/", "company/runs/"]);
});

test("README.md of the example documents every file, every field of every config file, and every option of the fake worker", () => {
  const readme = readFileSync(join(EXAMPLE, "README.md"), "utf8");
  // The part of the README that speaks of one file: from its heading to the next heading of the same level.
  const partOf = (file: string): string => {
    const at = readme.indexOf(`\n### \`${file}\``);
    assert.ok(at !== -1, `the README has a heading that names ${file}`);
    const rest = readme.slice(at + 1);
    const end = rest.indexOf("\n### ", 1);
    return end === -1 ? rest : rest.slice(0, end);
  };
  // The tree of the files, as the README draws it: every file of the example is one line of it.
  const atTree = readme.indexOf("```text\n");
  assert.ok(atTree !== -1, "the README draws the tree of its files");
  const tree = readme.slice(atTree, readme.indexOf("```", atTree + 8));
  for (const path of FILES) assert.ok(tree.includes(basename(path)), `the tree of the README names the file ${path}`);
  for (const [file, fields] of Object.entries(FIELDS)) {
    const part = partOf(file);
    for (const field of fields) {
      // A field is documented where a reader looks for it: at the start of a row of the table of its file.
      assert.match(part, new RegExp(`^\\| \`${literal(field)}\` \\|`, "m"), `the README has a row for the field ${field} of ${file}`);
    }
  }
  const worker = partOf("workers/fake-worker.ts");
  for (const option of ["--prompt-file", "--entry", "--root", "--as", "--ask"]) {
    assert.ok(worker.includes(`\`${option}\``), `the README names the option ${option} of the fake worker`);
  }
});

test("1. the example loads: openApp and startServe, and doctor finds no problem", async (t) => {
  const r = rig(t);
  // The copy was made as every test makes it: the company file of the example with server.port 0, and nothing else changed (section 2.4).
  const company = loadCompany(r.root);
  assert.deepEqual([company.name, company.modules, company.server.port, company.cli], ["Research desk", ["company/modules/desk.ts"], 0, "foreman"]);
  assert.deepEqual(companyOfCopy(), { name: "Research desk", modules: ["company/modules/desk.ts"], server: { port: 0 } }, "the example gives its name and its one module, and nothing else");

  const app = await r.open();
  const { ctx } = app;

  // Every config file, by the reader of its area: the two roles, the pipeline of three stages, the one headless transport.
  const roles = createRoles(ctx).list();
  assert.deepEqual(
    roles.map((role) => [role.id, role.name, role.charter, role.writes[0].path, role.manages]),
    [
      ["researcher", "Researcher", "company/roles/researcher/charter.md", "company/reports/researcher/<day>-<job>.md", []],
      ["reviewer", "Reviewer", "company/roles/reviewer/charter.md", "company/reports/reviewer/<day>-<job>.json", []],
    ],
  );
  assert.deepEqual(roles.map((role) => [role.defaultTask.length > 0, role.scheduleDefault]), [
    [true, { kind: "daily", time: "09:00" }],
    [true, { kind: "daily", time: "09:30" }],
  ]);
  const pipelines = loadPipelines(ctx);
  assert.deepEqual(
    pipelines.map((pipeline) => [pipeline.id, pipeline.title, pipeline.stages.map((stage) => [stage.name, stage.kind, stage.kind === "job" ? stage.role : stage.kind])]),
    [["brief", "A research brief", [["draft", "job", "researcher"], ["review", "job", "reviewer"], ["release", "operator", "operator"]]]],
  );
  assert.deepEqual(loadTransports(ctx).map((one) => [one.id, one.title, one.concurrency, one.cwd, one.env]), [["fake-cli", "Fake worker", 1, ".", {}]]);

  // What the module registered: a validator for each role, the handler of one section, one slice and one card, after those of the kernel.
  assert.deepEqual(app.validators.roles().sort(), ["researcher", "reviewer"]);
  assert.deepEqual(app.modules.list().map((one) => one.id), [...KERNEL_MODULES.map((one) => one.id), "desk"]);
  assert.deepEqual(app.modules.slices.map((one) => one.id), ["digest", "usage", "reports"]);
  assert.deepEqual(app.transports.ids(), ["bridge", "fake-cli"]);

  // The timers: the routine and one for each role. Each is off until the operator turns it on, with the schedule of the file.
  assert.deepEqual(
    app.timers.list().map((one) => [one.id, one.title, one.enabled, one.nextRunAt, one.spec]),
    [
      ["role:researcher", "Researcher: schedule", false, null, { kind: "daily", time: "09:00" }],
      ["role:reviewer", "Reviewer: schedule", false, null, { kind: "daily", time: "09:30" }],
      ["routine", "Routine", false, null, { kind: "daily", time: "09:00" }],
    ],
  );

  // The server answers, and its health has nothing to say: both roles are validated, the transport in force is registered, the files read clean.
  const served = await r.serve({ app });
  const health = body<Health & { ok: boolean; app: { pid: number; root: string } }>(await served.get("/api/health"));
  assert.deepEqual([health.ok, health.status, health.findings, health.transport?.id, health.app.pid, health.app.root], [true, "ok", [], "bridge", process.pid, r.root]);
  assert.deepEqual([served.handle.transport, served.handle.pid === process.pid], ["bridge", true]);

  // The state document: the company's name, the ten cards of the kernel and the one of the example, in that order.
  const state = body<StateDocument>(await served.get("/api/state"));
  assert.equal(state.company.name, "Research desk");
  assert.deepEqual(state.cards.map((card) => card.id), [...KERNEL_CARDS, "reports"]);
  assert.equal(state.cards.at(-1)?.title, "Reports");
  assert.deepEqual(state.roles.map((role) => [role.id, role.queued, role.lastTask, role.schedule?.enabled]), [["researcher", 0, null, false], ["reviewer", 0, null, false]]);

  // The doctor, a command of the machine: one line, no problem, and no warning either. It asks the port of server.json, and finds this company's server.
  const doctor = await r.cli(["doctor"]);
  assert.deepEqual([doctor.code, doctor.err, doctor.out.split("\n").filter((line) => line.trim() !== "").length], [0, "", 1], "one line on stdout, and nothing on stderr");
  assert.deepEqual(doctor.line, { ok: true, status: "ok", findings: [] });

  // With the server gone there is nothing to ask: with server.port 0 and no server.json the doctor probes no port (section 6.21), and still finds nothing.
  await served.handle.stop();
  assert.equal(r.exists("company/state/server.json"), false);
  assert.deepEqual((await r.cli(["doctor"])).line, { ok: true, status: "ok", findings: [] });

  // Nothing of this wrote into the company's files: what was loaded is what the example says.
  for (const path of FILES) {
    const expected = path === "company/config/company.json" ? `${JSON.stringify(companyOfCopy(), null, 2)}\n` : readFileSync(join(EXAMPLE, ...path.split("/")), "utf8");
    assert.equal(r.read(path), expected, `${path} is as the copy was made`);
  }
});
