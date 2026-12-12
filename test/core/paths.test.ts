import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { test, type TestContext } from "node:test";
import { companyPaths, inside, isPlainRelative, loadCompany, openCtx, Refusal, samePath, toRelative } from "../../src/core/index.ts";
import type { CompanyPaths } from "../../src/core/index.ts";
import { realPath } from "../../src/core/paths.ts";
import { failure, refusal } from "./helpers/check.ts";
import { makeTempDir, removeDir } from "./helpers/world.ts";

/** A root of the test's own, and beside it a folder that is outside it; both in `base`. */
function folders(t: TestContext): { base: string; root: string; outside: string } {
  const base = makeTempDir("foreman-paths-");
  const root = join(base, "root");
  const outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "outside the company");
  t.after(() => removeDir(base));
  return { base, root, outside };
}

/** A link at `at` that leads to `target`. False where the system does not let a test make one, which it then says. */
function link(t: TestContext, target: string, at: string, kind: "junction" | "dir" | "file" = process.platform === "win32" ? "junction" : "dir"): boolean {
  try {
    symlinkSync(target, at, kind);
    return true;
  } catch (error) {
    t.diagnostic(`a link could not be made on this machine (${(error as NodeJS.ErrnoException).code}): the link is not tested here`);
    return false;
  }
}

test("24. isPlainRelative says yes to company/reports/a.md and no to /a, C:/a, a/../b, a/./b, a//b and a\\b", () => {
  const yes = ["company/reports/a.md", "a", "a.md", "company/reports/researcher/<day>-<job>.md", ".hidden/report.md", "roles/researcher/charter.md", "company/runs/<run>/verdict.json", "a-b_c.d/e-f"];
  for (const path of yes) assert.equal(isPlainRelative(path), true, path);
  const no = [
    "/a",
    "C:/a",
    "a/../b",
    "a/./b",
    "a//b",
    "a\\b",
    "",
    ".",
    "..",
    "./a",
    "a/",
    "a/..",
    "C:\\a",
    "c:/a",
    "a:b",
    "a./b",
    "a /b",
    "a/ b",
    "NUL",
    "con.txt",
    "company/NUL/x",
    "COM¹",
    "a/b/../c",
    " a",
    "a ",
  ];
  for (const path of no) assert.equal(isPlainRelative(path), false, JSON.stringify(path));
  assert.equal(isPlainRelative("a\0b"), false, "a NUL byte");
});

test("25. inside refuses .., an absolute path outside, and a path that leaves the root after resolving; it accepts a relative path and an absolute path inside", (t) => {
  const { root, outside } = folders(t);
  mkdirSync(join(root, "company", "reports"), { recursive: true });
  writeFileSync(join(root, "company", "reports", "a.md"), "a report");
  const report = join(root, "company", "reports", "a.md");

  refusal(() => inside(root, ".."), 403, `'..' is outside the company folder: give a path under the root, relative to it or absolute`);
  refusal(() => inside(root, join("..", "x")), 403, /is outside the company folder/);
  refusal(() => inside(root, outside), 403, /is outside the company folder/);
  refusal(() => inside(root, join(outside, "secret.txt")), 403, /is outside the company folder/);
  // An absolute path from the top of the disk, which is nobody's company folder.
  refusal(() => inside(root, join(resolve(sep), "elsewhere", "x")), 403, /is outside the company folder/);
  // Up and out, and not far enough to be seen before the dots are counted.
  refusal(() => inside(root, "company/../../out"), 403, /is outside the company folder/);
  refusal(() => inside(root, "company/reports/../../../elsewhere/x.md"), 403, /is outside the company folder/);

  assert.equal(inside(root, "company/reports/a.md"), report);
  assert.equal(inside(root, report), report, "an absolute path inside");
  assert.equal(inside(root, "company/reports/../reports/a.md"), report, "a path that goes up and comes back");
  // A path is judged by where it leads, and not by its dots: up out of the root and back into it by name leads inside.
  assert.equal(inside(root, join("..", root.split(sep).at(-1) ?? "", "company", "reports", "a.md")), report);
  assert.equal(inside(root, "company/reports/not-written-yet.md"), join(root, "company", "reports", "not-written-yet.md"), "a file that is not there yet");
  assert.equal(inside(root, "."), root);
  assert.equal(inside(root, root), root);
});

test("a name that Windows would read as another is refused inside the root too, on every system", (t) => {
  const { root } = folders(t);
  mkdirSync(join(root, "company", "reports"), { recursive: true });
  // Windows drops a blank at the end of a name: ".. " would go up.
  refusal(() => inside(root, ".. /x"), 403, /outside the company folder|not a plain path/);
  refusal(() => inside(root, "company/reports/a.md:stream"), 403, /not a plain path under the company folder: no drive/);
  refusal(() => inside(root, "company/NUL"), 403, /no device name/);
  refusal(() => inside(root, "company/reports/a."), 403, /no dot or blank at the end of a name/);
  refusal(() => inside(root, `company${"\0"}/reports`), 403, /has a NUL byte/);
});

test("inside refuses a path that leaves the root through a link, after resolving; a link to a folder inside stays inside", (t) => {
  const { root, outside } = folders(t);
  const reports = join(root, "company", "reports");
  mkdirSync(reports, { recursive: true });
  if (!link(t, outside, join(reports, "elsewhere"))) return;
  // The text of the path never leaves the root. The disk does.
  refusal(() => inside(root, "company/reports/elsewhere"), 403, /is outside the company folder/);
  refusal(() => inside(root, "company/reports/elsewhere/secret.txt"), 403, /is outside the company folder/);
  refusal(() => toRelative(root, join(reports, "elsewhere", "secret.txt")), 403, /is outside the company folder/);
  if (link(t, join(outside, "secret.txt"), join(reports, "linked.md"), "file")) {
    refusal(() => inside(root, "company/reports/linked.md"), 403, /is outside the company folder/);
  }

  const drafts = join(root, "company", "drafts");
  mkdirSync(drafts);
  if (link(t, drafts, join(reports, "mine"))) {
    assert.equal(inside(root, "company/reports/mine"), drafts, "the real path is what comes back");
    assert.equal(toRelative(root, "company/reports/mine/new.md"), "company/drafts/new.md");
  }
});

test("a link that leads nowhere is refused: it cannot be followed today, and tomorrow it may lead anywhere", (t) => {
  const { root, outside } = folders(t);
  if (!link(t, join(outside, "not-there"), join(root, "dangling"))) return;
  refusal(() => inside(root, "dangling/x.md"), 403, /cannot be resolved under the company folder: "dangling" is a link that leads nowhere/);
});

test("a path that is there and that the disk will not say where it leads is refused, and not taken for the place its name says", () => {
  // No disk that a test can make says this of a path on every system alike (on Windows it is a
  // reparse point of another kind: a file of a cloud store, a link to an application), so a disk
  // stands in, and each answer of it is looked at one by one.
  const silent = (): never => {
    throw Object.assign(new Error("a name the disk will not resolve"), { code: "UNKNOWN" });
  };
  const file = join("a", "company", "file.md");
  failure(() => realPath(file, { real: silent, standing: () => ({ isSymbolicLink: () => false }) }), "path.unresolved", '"file.md" is there and cannot be resolved (a name the disk will not resolve): it cannot be followed safely, so give a plain path under the company folder');
  // A link, and the disk as silent: it leads nowhere today.
  failure(() => realPath(file, { real: silent, standing: () => ({ isSymbolicLink: () => true }) }), "path.dangling", '"file.md" is a link that leads nowhere: remove the link, or give it a target');

  // Not there, and the disk says so of every part but one: that one is resolved, and the rest is put back.
  const there = join("a", "company");
  const asked: string[] = [];
  const real = realPath(join(there, "new", "file.md"), {
    real: (path) => {
      asked.push(path);
      if (path !== there) throw Object.assign(new Error("no such file or directory"), { code: "ENOENT" });
      return join("A", "COMPANY");
    },
    standing: (path) => (path === there ? { isSymbolicLink: () => false } : undefined),
  });
  assert.deepEqual(asked, [join(there, "new", "file.md"), join(there, "new"), there], "it asked about the file, then about its folder, then about what is there");
  assert.equal(real, join("A", "COMPANY", "new", "file.md"));

  // Nothing of it is there, up to the top of the disk: it comes back as it was written, and the caller says whether that is under the root.
  const top = join(sep, "a-drive-that-is-not-there", "file.md");
  assert.equal(realPath(top, { real: silent, standing: () => undefined }), top);
});

test("a ring of links is refused the same way, and a root that is one is not a company folder", (t) => {
  const { root } = folders(t);
  if (!link(t, join(root, "ring"), join(root, "ring"), "file")) return;
  // The disk says of a ring neither that it is not there nor where it leads. Its name is not taken for the place.
  refusal(() => inside(root, "ring/x.md"), 403, /cannot be resolved under the company folder: "ring" is a link that leads nowhere/);
  refusal(() => inside(root, "ring"), 403, /cannot be resolved under the company folder: "ring" is a link that leads nowhere/);
  failure(() => openCtx(join(root, "ring")), "root.missing", /is not a company folder: it cannot be opened \(.*\)\. Give the folder of the company with --root$/);
});

test("a path is judged as it is written before the disk is asked, and as the disk names it after: a device name is refused both ways", (t) => {
  const { root, base } = folders(t);
  // Nothing under the root is there on the disk, so nothing of this can come from resolving it.
  for (const [path, words] of [
    ["company/NUL", /no device name/],
    ["company/reports/a.md:stream", /no drive/],
    ["company/reports/a.", /no dot or blank at the end of a name/],
    ["COM¹/x", /no device name/],
  ] as const) {
    refusal(() => inside(root, path), 403, words);
    refusal(() => toRelative(root, path), 403, words);
  }
  // Not under the root by its own text, and under it by where the disk says it leads: judged there.
  if (!link(t, root, join(base, "again"))) return;
  refusal(() => inside(root, join(base, "again", "company", "NUL")), 403, /no device name/);
  assert.equal(inside(root, join(base, "again", "company", "x.md")), join(root, "company", "x.md"));
});

test("26. toRelative gives forward slashes; it refuses a path outside", (t) => {
  const { root, outside } = folders(t);
  mkdirSync(join(root, "company", "reports"), { recursive: true });
  writeFileSync(join(root, "company", "reports", "a.md"), "a report");
  assert.equal(toRelative(root, join(root, "company", "reports", "a.md")), "company/reports/a.md");
  assert.equal(toRelative(root, "company/reports/a.md"), "company/reports/a.md", "a path that is relative stays as it is");
  assert.equal(toRelative(root, "./company//reports/../reports/a.md"), "company/reports/a.md", "made plain");
  assert.equal(toRelative(root, ["company", "reports", "a.md"].join(sep)), "company/reports/a.md", "the separators of the system become forward slashes");
  assert.equal(toRelative(root, join(root, "company", "reports", "not-there", "b.md")), "company/reports/not-there/b.md");
  assert.equal(toRelative(root, "."), "", "the root itself");
  refusal(() => toRelative(root, outside), 403, /is outside the company folder/);
  refusal(() => toRelative(root, ".."), 403, /is outside the company folder/);
  refusal(() => toRelative(root, join(outside, "secret.txt")), 403, /is outside the company folder/);
});

test("27. samePath is true for the same text, and for a different case only on win32 and darwin", () => {
  assert.equal(samePath("company/reports/a.md", "company/reports/a.md"), true);
  const caseBlind = process.platform === "win32" || process.platform === "darwin";
  assert.equal(samePath("company/reports/A.md", "company/reports/a.md"), caseBlind, `a different case on ${process.platform}`);
  assert.equal(samePath("company/reports/a.md", "company/reports/b.md"), false);
  assert.equal(samePath("a.md", "a.md "), false, "a blank is another character");
});

test("28. companyPaths gives the paths of §6.5.1 and §6.21 from the defaults, and from a paths.state that is given", (t) => {
  const { root } = folders(t);
  const config = join(root, "company", "config");
  mkdirSync(config, { recursive: true });
  const expected = (state: string, instructions: string, automation: string): CompanyPaths => ({
    company: join(root, "company"),
    roles: join(config, "roles.json"),
    pipelines: join(config, "pipeline.json"),
    transports: join(config, "transports.json"),
    state,
    ledger: join(state, "foreman.db"),
    log: join(state, "foreman.log"),
    server: join(state, "server.json"),
    prompts: join(state, "prompts"),
    watch: join(state, "watch"),
    instructions,
    automation,
  });
  assert.deepEqual({ ...companyPaths(root, loadCompany(root)) }, expected(join(root, "company", "state"), join(config, "instructions.md"), join(config, "automation.md")));

  writeFileSync(
    join(config, "company.json"),
    JSON.stringify({ paths: { state: "company/run/state", instructions: "company/rules.md", automation: "company/worker.md" } }),
  );
  const given = { ...companyPaths(root, loadCompany(root)) };
  assert.deepEqual(given, expected(join(root, "company", "run", "state"), join(root, "company", "rules.md"), join(root, "company", "worker.md")));
  for (const [name, path] of Object.entries(given)) {
    assert.ok(path.startsWith(root + sep), `${name} is under the root`);
  }
});

test("a folder of state that is a link out of the root is refused before anything opens a file in it", (t) => {
  const { root, outside } = folders(t);
  mkdirSync(join(root, "company", "config"), { recursive: true });
  writeFileSync(join(root, "company", "config", "company.json"), "{}");
  if (!link(t, outside, join(root, "company", "state"))) return;
  refusal(() => companyPaths(root, loadCompany(root)), 403, /outside the company folder/);
  assert.throws(
    () => openCtx(root),
    (error: unknown) => error instanceof Refusal && error.status === 403,
  );
  assert.equal(existsSync(join(outside, "foreman.db")), false, "nothing was made outside the root");
});
