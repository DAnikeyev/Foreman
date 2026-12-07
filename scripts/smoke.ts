// The check of the package. It packs the repository exactly as npm would publish it, installs the
// tarball into a scratch folder outside the source tree, and runs a consumer against nothing but the
// installed package. It is the only check that dist/ works on its own: type-checking the sources
// proves nothing about the compiled JavaScript, the type declarations and the page's static files.
//
// What the smoke proves, in order:
// 1. The tarball installs, and it holds dist/index.d.ts, the bin and dist/web/index.html.
// 2. A consumer that imports the package by name can run the example company on it (consumer.ts):
//    a task of the example's researcher role is queued, done by the example's fake worker, and
//    accepted by the company's validator, with a usage row; the installed command line prints one
//    line of JSON for `doctor`.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface PackageJson {
  name: string;
  bin?: Record<string, string>;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageJson;

// When npm started this script it leaves the path of its own CLI here. Going through that
// path with node needs no shell, and a shell is the only way to start "npm" on Windows.
const npmCli = process.env.npm_execpath;

/** Runs a command to the end; on failure prints what it said and exits with its code. */
function run(command: string, args: string[], cwd: string, shell = false): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", shell });
  if (result.error !== undefined || result.status !== 0) {
    console.error(`smoke: "${command} ${args.join(" ")}" failed in ${cwd}`);
    console.error(result.error?.message ?? "");
    console.error(result.stdout ?? "");
    console.error(result.stderr ?? "");
    process.exit(result.status ?? 1);
  }
  return result.stdout ?? "";
}

/** Runs an npm command in the given folder on any platform. */
function npm(args: string[], cwd: string): string {
  if (npmCli !== undefined && npmCli !== "") return run(process.execPath, [npmCli, ...args], cwd);
  return run("npm", args, cwd, process.platform === "win32");
}

function fail(message: string): never {
  console.error(`smoke: ${message}`);
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), "foreman-smoke-"));
try {
  npm(["pack", "--pack-destination", scratch, "--json"], root);
  const tarball = readdirSync(scratch).find((entry) => entry.endsWith(".tgz"));
  if (tarball === undefined) fail("npm pack wrote no tarball");

  const consumer = join(scratch, "consumer");
  mkdirSync(consumer);
  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({ name: "foreman-smoke-consumer", private: true, type: "module" }),
  );
  // The consumer and a copy of the example are taken out of the source tree, so that nothing but
  // the installed tarball can satisfy the one, and the company that runs is never the repository's.
  cpSync(join(root, "smoke", "consumer.ts"), join(consumer, "consumer.ts"));
  cpSync(join(root, "examples", "research-desk"), join(consumer, "research-desk"), { recursive: true });

  npm(["install", "--no-audit", "--no-fund", "--no-package-lock", join(scratch, tarball)], consumer);

  const installed = join(consumer, "node_modules", pkg.name);
  for (const needed of ["dist/index.d.ts", "dist/web/index.html"]) {
    if (!existsSync(join(installed, needed))) fail(`the installed package has no ${needed}`);
  }
  for (const bin of Object.values(pkg.bin ?? {})) {
    if (!existsSync(join(installed, bin))) fail(`the installed package has no ${bin}: the bin was not packed`);
  }

  const consumerOut = run(process.execPath, ["consumer.ts"], consumer).trim();
  const lastLine = consumerOut.split("\n").at(-1) ?? "";
  let report: { ok?: boolean; company?: string } = {};
  try {
    report = JSON.parse(lastLine) as { ok?: boolean; company?: string };
  } catch {
    fail(`the consumer's last line is not JSON: ${lastLine}`);
  }
  if (report.ok !== true) fail(`the consumer did not report ok: ${consumerOut}`);

  console.log(`smoke: ${pkg.name} packed, installed and run from ${tarball}: ${report.company ?? "the example company worked"}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
