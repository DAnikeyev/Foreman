// The doctor's one probe of the port (§6.20), as a finding: nothing answered, this company's server
// answered, or another did. Nothing here asks a port: health is given what answered.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rmSync, symlinkSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { iso } from "../../src/core/index.ts";
import { serverFinding } from "../../src/health/index.ts";
import { rig } from "./helpers/rig.ts";

/** What `/api/health` answers from a server of Foreman (§6.19): its health, and what it says of itself. */
function answerOf(root: unknown): Record<string, unknown> {
  return { ok: true, status: "ok", findings: [], app: { pid: 4242, startedAt: iso(0), uptimeSeconds: 3, root, version: "0.0.0" } };
}

/** What the doctor says of a port another holds. */
function taken(port: number, what: string): Record<string, unknown> {
  return {
    code: "server.foreign",
    severity: "problem",
    message: `port ${port} is taken by ${what}: change server.port in company/config/company.json`,
    fix: "Change server.port in company/config/company.json.",
  };
}

test("18. serverFinding: nothing answered, server.absent; this company answered, nothing; another company, and another program, server.foreign", (t) => {
  const ctx = rig(t).world.ctx;
  const absent = { code: "server.absent", severity: "warning", message: "The server is not running on http://127.0.0.1:8787.", fix: "foreman start" };
  assert.deepEqual(serverFinding(ctx, 8787, null), absent);
  assert.deepEqual(serverFinding(ctx, 65_535, null), { ...absent, message: "The server is not running on http://127.0.0.1:65535." });
  assert.deepEqual(serverFinding(ctx, 8787, undefined), absent, "a probe that gave nothing at all is a probe nobody answered");

  // This company's server: the root it tells of is this root.
  assert.equal(serverFinding(ctx, 8787, answerOf(ctx.root)), null);
  assert.equal(serverFinding(ctx, 8787, answerOf(`${ctx.root}${sep}`)), null, "a separator at the end names the same folder");

  // Another company's server: the one that answers is told by its root, and the port is not to be taken from it.
  const other = `${ctx.root}-desk`;
  assert.deepEqual(serverFinding(ctx, 8787, answerOf(other)), taken(8787, `Foreman of another company (${other})`));

  // Another program: a page, an empty answer, an error, a number, or an answer that says no root.
  const answers: unknown[] = [
    "<html><body>It works!</body></html>",
    {},
    { ok: false, error: "the ledger cannot be opened" },
    { ok: true },
    { ok: true, app: { pid: 4242 } },
    { ok: true, app: { root: "" } },
    42,
    [],
    "undefined",
  ];
  for (const answer of answers) {
    assert.deepEqual(serverFinding(ctx, 8787, answer), taken(8787, "another program"), JSON.stringify(answer));
  }
});

test("the command of the fix is the company's own, and the root of another company is cut when it is long", (t) => {
  const ctx = rig(t, { world: { company: { cli: "node fm.js" } } }).world.ctx;
  assert.equal(serverFinding(ctx, 8787, null)?.fix, "node fm.js start");
  const far = `/${"very-long-name/".repeat(40)}`;
  assert.deepEqual(serverFinding(ctx, 8787, answerOf(far)), taken(8787, `Foreman of another company (${far.slice(0, 200)}…)`));
});

test("a folder spelled in another case is this company on a system that ignores case, and another on one that does not (§2.3)", (t) => {
  const ctx = rig(t).world.ctx;
  const spelled = ctx.root.toUpperCase();
  const finding = serverFinding(ctx, 8787, answerOf(spelled));
  const ignoresCase = process.platform === "win32" || process.platform === "darwin";
  if (ignoresCase) assert.equal(finding, null);
  else assert.deepEqual(finding, taken(8787, `Foreman of another company (${spelled})`));
});

test("a root that is not absolute is another program's answer, whoever's folder it would name from here; a link to the company's folder is this company's (§6.20, §6.21)", (t) => {
  const ctx = rig(t).world.ctx;
  // The company's own name is a relative path, and from the folder that holds the company it is the company's folder exactly. It is made so, and not
  // taken from where the test's folders lie: a path relative to the working folder is absolute when the two are on other drives.
  const name = relative(dirname(ctx.root), ctx.root);
  assert.equal(isAbsolute(name), false);
  assert.equal(resolve(dirname(ctx.root), name), resolve(ctx.root), "the test's own check");
  for (const said of [name, ".", "..", "company"]) {
    assert.deepEqual(serverFinding(ctx, 8787, answerOf(said)), taken(8787, "another program"), JSON.stringify(said));
  }

  // A link to the company's folder names it, as the disk names it; a link beside it is another company's.
  const link = `${ctx.root}-link`;
  symlinkSync(ctx.root, link, process.platform === "win32" ? "junction" : "dir");
  t.after(() => rmSync(link, { recursive: true, force: true }));
  assert.equal(serverFinding(ctx, 8787, answerOf(link)), null);
  assert.deepEqual(serverFinding(ctx, 8787, answerOf(`${link}-desk`)), taken(8787, `Foreman of another company (${link}-desk)`));
  // A root that is absolute and is nowhere is nobody's: another company's by its name, and not an error of the probe.
  assert.deepEqual(serverFinding(ctx, 8787, answerOf(`${ctx.root}-nowhere`)), taken(8787, `Foreman of another company (${ctx.root}-nowhere)`));
});
