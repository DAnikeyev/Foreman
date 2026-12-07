import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TOKEN, TOKEN_HEADER, web } from "./helpers/page.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** Every module of the page, by file name: the shell and what it needs of the DOM. */
const modules: Record<string, string> = Object.fromEntries(
  readdirSync(web)
    .filter((name) => name.endsWith(".js"))
    .sort()
    .map((name) => [name, readFileSync(join(web, name), "utf8")]),
);
const source: string = modules["shell.js"];
const everything: string = Object.values(modules).join("\n");
const architecture: string = readFileSync(resolve(web, "..", "..", "docs", "ARCHITECTURE.md"), "utf8").replaceAll("\r\n", "\n");
const address = (file: string): string => JSON.stringify(pathToFileURL(file).href);

/** What a module imports, by the name it was given. */
const importsOf = (name: string): string[] => [...modules[name].matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\s+["']([^"']+)["']/g)].map(([, from, bare]) => from ?? bare);

/** Runs Node with the arguments given. A child that does not end in time is stopped by its handle. */
function runNode(args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done, reject) => {
    const options = { windowsHide: true, shell: false, timeout: 30_000, encoding: "utf8" as const };
    execFile(process.execPath, args, options, (error, out, err) => {
      if (error !== null && error.code === undefined) return reject(error);
      done({ code: error === null ? 0 : typeof error.code === "number" ? error.code : -1, out, err });
    });
  });
}

/** The code the architecture document shows after a marker line, up to the end of its block. */
function shownInDocument(after: string): string {
  const at = architecture.indexOf(after);
  assert.ok(at >= 0, `the architecture document no longer says "${after}"`);
  return architecture.slice(at + after.length).split("```")[0].trim();
}

test("2: every module of the page passes node --check, in a child process that is stopped by its handle", async () => {
  assert.deepEqual(Object.keys(modules), ["dom.js", "shell.js"]);
  for (const name of Object.keys(modules)) {
    const result = await runNode(["--check", join(web, name)]);
    assert.deepEqual([result.code, result.err], [0, ""], name);
  }
});

test("the page evaluates no string and writes no script: no eval, no Function from a string, no window, one innerHTML", () => {
  for (const forbidden of ["eval(", "new Function(", "insertAdjacentHTML", "document.write", "outerHTML", "srcdoc", "import("]) {
    assert.equal(everything.includes(forbidden), false, forbidden);
  }
  assert.equal(/\bwindow\b/.test(everything), false);
  assert.equal((everything.match(/\binnerHTML\s*=/g) ?? []).length, 1);
  assert.equal(/\bstyle\b/.test(everything.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), false, "the page writes no style attribute");
});

test("the page knows no route of a product: the state and the stream are the only addresses it names", () => {
  assert.deepEqual([...new Set(everything.match(/\/api\/[\w-]+/g))].sort(), ["/api/state", "/api/stream"]);
});

test("the modules of the page import one another by a name beside them, and the one script reaches every module", () => {
  const reached = new Set(["shell.js"]);
  for (const name of reached) {
    for (const specifier of importsOf(name)) {
      assert.match(specifier, /^\.\/[\w-]+\.js$/, `${name} imports "${specifier}", which is not a module beside it`);
      reached.add(specifier.slice(2));
    }
  }
  // Every module is reached from the script of the page: nothing is served that nothing starts.
  assert.deepEqual([...reached].sort(), Object.keys(modules));
  assert.match(readFileSync(join(web, "index.html"), "utf8"), /<script type="module" src="shell.js"><\/script>/);
});

test("the shell has one export, what it needs of the DOM two, and nothing starts where there is no document", async () => {
  const root = JSON.stringify(pathToFileURL(web).href);
  const script = `const names = {}; for (const file of ${JSON.stringify(Object.keys(modules))}) names[file] = Object.keys(await import(${root} + "/" + file)).sort(); process.stdout.write(JSON.stringify(names));`;
  const result = await runNode(["--input-type=module", "--eval", script]);
  assert.equal(result.err, "");
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.out), { "dom.js": ["createRedraw", "fieldsOf"], "shell.js": ["createShell"] });
});

test("the export is the one the architecture document shows, and the boot block is at the end of the module as it is written there", () => {
  const signature = "export function createShell(env) {";
  const exported = shownInDocument("// The export of src/web/shell.js (plain JavaScript, an ES module)");
  assert.ok(exported.includes(signature));
  assert.ok(source.includes(exported.slice(0, exported.indexOf(signature) + signature.length)), "the JSDoc and the signature changed");
  assert.ok(source.trimEnd().endsWith(shownInDocument("// excerpt: src/web/shell.js")), "the boot block changed or is not at the end");
});

test("the page starts by itself: the boot block reads the token and the name of its header from the meta tags, and gives the shell the page's own functions", async () => {
  const script = [
    `const { FakeDocument } = await import(${address(join(here, "helpers", "fake-document.ts"))});`,
    `const { served } = await import(${address(join(here, "helpers", "page.ts"))});`,
    "const asked = [];",
    "globalThis.setTimeout = () => 0;",
    "globalThis.fetch = async (url, init = {}) => {",
    "  asked.push({ url, init });",
    "  const body = url === '/api/state' ? { cards: [{ id: 'one', title: 'One', order: 0, html: '<button data-post=\"/api/thing\" data-body=\"{}\">Go</button>' }] } : { ok: true };",
    "  return { ok: true, status: 200, json: async () => body };",
    "};",
    "const joined = [];",
    'Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { constructor(url) { joined.push(url); } addEventListener() {} } });',
    "globalThis.document = new FakeDocument(served());",
    `await import(${address(join(web, "shell.js"))});`,
    "for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => setImmediate(done));",
    'globalThis.document.dispatch("click", globalThis.document.querySelector("[data-post]"));',
    "for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => setImmediate(done));",
    "const { writes } = globalThis.document;",
    "process.stdout.write(JSON.stringify({ asked, joined, writes: writes.map((one) => one.html) }));",
  ].join("\n");
  const result = await runNode(["--input-type=module", "--eval", script]);
  assert.equal(result.err, "");
  assert.equal(result.code, 0);
  const seen = JSON.parse(result.out);
  // The header is not the one the company file names by default: its name came from the meta tag.
  assert.equal(TOKEN_HEADER, "X-Page-Token");
  assert.deepEqual(seen.joined, ["/api/stream"]);
  assert.deepEqual(seen.asked, [
    { url: "/api/state", init: { headers: { Accept: "application/json" } } },
    { url: "/api/thing", init: { method: "POST", headers: { [TOKEN_HEADER]: TOKEN, "Content-Type": "application/json" }, body: "{}" } },
    { url: "/api/state", init: { headers: { Accept: "application/json" } } },
  ]);
  assert.deepEqual(seen.writes, ['<button data-post="/api/thing" data-body="{}">Go</button>']);
});
