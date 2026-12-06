// The name and the version of the package, as the page and the error line show them: the version is
// read from the package.json two folders above the module, once, when the module is loaded.

import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { NAME, VERSION } from "../../src/core/index.ts";
import { makeTempDir, removeDir, runNode } from "./helpers/world.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("37. NAME is \"foreman\"; VERSION is the version of the package.json of the package", async (t) => {
  assert.equal(NAME, "foreman");
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { version?: unknown };
  assert.equal(VERSION, pkg.version, "in a checkout: src/core is two folders below the package");

  // A copy of the module, two folders below a folder of its own: what a built package looks like.
  const base = makeTempDir("foreman-version-");
  t.after(() => removeDir(base));
  const copied = async (pkg: Record<string, unknown> | undefined): Promise<string> => {
    const home = join(base, `home-${readdirSync(base).length}`);
    const module = join(home, "pkg", "core");
    mkdirSync(module, { recursive: true });
    for (const name of ["config.ts", "errors.ts", "types.ts"]) copyFileSync(join(REPO, "src", "core", name), join(module, name));
    if (pkg !== undefined) writeFileSync(join(home, "package.json"), JSON.stringify({ type: "module", ...pkg }));
    return copiedVersion(pathToFileURL(join(module, "config.ts")).href);
  };
  assert.equal(await copied(undefined), "unknown", "no package.json two folders above");
  assert.equal(await copied({ name: "some-package" }), "unknown", "a package.json with no version");
  assert.equal(await copied({ version: "" }), "unknown", "an empty version");
  assert.equal(await copied({ version: "9.9.9" }), "9.9.9", "the version of that package");
});

/** What a copy of the module says its version is, read by a process of its own. */
async function copiedVersion(module: string): Promise<string> {
  const answer = await runNode(["--input-type=module", "--eval", "const { VERSION } = await import(process.env.FOREMAN_TEST_MODULE); process.stdout.write(VERSION);"], {
    env: { FOREMAN_TEST_MODULE: module },
  });
  assert.equal(answer.err, "");
  return answer.code === 0 ? answer.out : `the process ended with ${answer.code}`;
}
