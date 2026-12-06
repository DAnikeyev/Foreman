// `init` (§6.18): a company that works, written into an empty folder, and nothing written over. The
// skeleton is the least a company needs (§6.5); every file of it is the operator's to change after.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { closeCtx, loadCompany, openCtx } from "../../src/core/index.ts";
import { loadPipelines } from "../../src/pipeline/index.ts";
import { createRoles } from "../../src/roles/index.ts";
import type { Roles } from "../../src/roles/index.ts";
import { makeTempDir } from "../core/helpers/world.ts";
import { rig } from "./helpers/rig.ts";

/** The five files of the skeleton, as the line of `init` names them: relative to the root, with forward slashes. */
const FILES = [
  "company/config/company.json",
  "company/config/roles.json",
  "company/roles/helper/charter.md",
  "company/config/pipeline.json",
  "company/config/instructions.md",
];

/** A folder of the test's own, removed when the test ends. */
function folder(t: TestContext): string {
  const parent = makeTempDir("foreman-cli-");
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return parent;
}

/** A file under the root, by its relative path with forward slashes. */
function fileOf(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

test("20. init in an empty folder writes the skeleton; a second init keeps every file and names them; doctor on the result finds no problem", async (t) => {
  const r = rig(t);
  const parent = folder(t);
  const root = join(parent, "new-company");

  const first = await r.run("init", "--root", root);
  assert.equal(first.code, 0);
  assert.deepEqual(first.line, { ok: true, created: FILES, kept: [] });
  assert.deepEqual(readdirSync(root), ["company"], "the folder is made, with the company in it and nothing else");
  // No ledger was made: `init` opens no context.
  assert.equal(existsSync(join(root, "company", "state")), false);
  // The name of the company is its folder's.
  assert.deepEqual(JSON.parse(readFileSync(fileOf(root, FILES[0]), "utf8")), { name: "new-company" });

  // Every file is as its area reads it: one role with its charter there, and one pipeline of one job stage for that role.
  assert.equal(loadCompany(root).name, "new-company");
  const ctx = openCtx(root);
  let roles: ReturnType<Roles["list"]> = [];
  let pipelines: ReturnType<typeof loadPipelines> = [];
  try {
    roles = createRoles(ctx).list();
    pipelines = loadPipelines(ctx);
  } finally {
    closeCtx(ctx);
  }
  assert.deepEqual(
    roles.map((one) => [one.id, one.charter, one.defaultTask.length, one.writes.length]),
    [["helper", FILES[2], 1, 1]],
  );
  assert.equal(existsSync(fileOf(root, FILES[2])), true, "the charter the role names is there");
  assert.deepEqual(
    pipelines.map((one) => [one.id, one.stages.map((stage) => [stage.kind, stage.name, stage.kind === "job" ? stage.role : null])]),
    [["first-look", [["job", "report", "helper"]]]],
  );
  // Markdown with the line ending of the repository, on every system (§2.3), and a heading first.
  for (const path of [FILES[2], FILES[4]]) assert.equal(readFileSync(fileOf(root, path), "utf8").includes("\r"), false);
  assert.match(readFileSync(fileOf(root, FILES[4]), "utf8"), /^# Standing instructions\n/);
  assert.match(readFileSync(fileOf(root, FILES[2]), "utf8"), /^# Helper\n/);

  // A second `init` keeps every file and names them.
  const again = await r.run("init", "--root", root);
  assert.deepEqual(again.line, { ok: true, created: [], kept: FILES });
  assert.deepEqual(JSON.parse(readFileSync(fileOf(root, FILES[0]), "utf8")), { name: "new-company" });

  // What the operator changed is kept as it is; what is gone is written again.
  writeFileSync(fileOf(root, FILES[0]), '{\n  "name": "My desk"\n}\n');
  rmSync(fileOf(root, FILES[2]));
  writeFileSync(join(parent, "notes.txt"), "not a file of the company");
  const third = await r.run("init", "--root", root);
  assert.deepEqual(third.line, { ok: true, created: [FILES[2]], kept: [FILES[0], FILES[1], FILES[3], FILES[4]] });
  assert.deepEqual(JSON.parse(readFileSync(fileOf(root, FILES[0]), "utf8")), { name: "My desk" });

  // Doctor on the result, with `server.port` set to 0 in its company.json (§2.4): no problem.
  writeFileSync(fileOf(root, FILES[0]), '{\n  "name": "My desk",\n  "server": { "port": 0 }\n}\n');
  const doctor = await r.run("doctor", "--root", root);
  assert.equal(doctor.code, 0, doctor.raw);
  const findings = doctor.line.findings as { code: string; severity: string }[];
  assert.equal(doctor.line.status, "ok");
  assert.deepEqual(findings.map((one) => [one.severity, one.code]), [["info", "role.no-validator"]], "a new company has no validator for its role: said, and no problem");

  // And the company works: its pipeline starts, and its role takes a task with its default.
  const run = await r.run("run", "start", "--root", root);
  assert.deepEqual(
    [(run.line.run as { pipeline: string }).pipeline, (run.line.run as { status: string }).status],
    ["first-look", "queued"],
  );
  const task = await r.run("task", "add", "helper", "--root", root);
  assert.deepEqual([(task.line.job as { role: string }).role, (task.line.job as { status: string }).status, (task.line.job as { task: string[] }).task.length], ["helper", "queued", 1]);
  assert.equal(readdirSync(parent).includes("notes.txt"), true, "a file that is not the company's is not touched");
});

test("20b. init writes into the working folder when no root is given; a root that is a file is refused; a long name is cut to what a name may be", async (t) => {
  const r = rig(t);
  const parent = folder(t);
  // Neither the option nor the session says where: the working folder does (§6.18).
  const before = r.enter();
  delete process.env.FOREMAN_ROOT;
  process.chdir(parent);
  const bare = await r.run("init");
  assert.deepEqual(bare.line, { ok: true, created: FILES, kept: [] });
  assert.equal(loadCompany(parent).name, basename(parent), "the name of the company is its folder's");

  // A path that is a file is no folder for a company.
  const file = join(parent, "a-file");
  writeFileSync(file, "not a folder");
  const refused = await r.run("init", "--root", file);
  assert.equal(refused.code, 1);
  assert.equal(refused.line.error, `"${file}" is not a folder: give the folder of the company with --root`);
  assert.equal(readFileSync(file, "utf8"), "not a folder");

  // The name is cut to the 80 characters a name may be (§6.5.3).
  const long = join(parent, "n".repeat(100));
  assert.equal((await r.run("init", "--root", long)).code, 0);
  assert.equal((JSON.parse(readFileSync(fileOf(long, FILES[0]), "utf8")) as { name: string }).name.length, 80);
  assert.equal(loadCompany(long).name.length, 80);
  // Out of the folder before it is removed: Windows removes no folder a process stands in.
  process.chdir(before);
});
