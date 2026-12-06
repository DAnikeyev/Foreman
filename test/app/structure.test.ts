// The structure of the kernel (§7.13, tests 32 to 40), each rule a test: who may import whom, and only
// through what; how long a file may be; what the public API holds; what is nowhere under `src`; and whether
// the repository is as the document says. The files are read with the reader of source.ts, whose own test
// is source.test.ts, and the document is read as it is written (helpers/architecture.ts).
//
// Where the rules name one exception, the one line of `src/cli/wiring.ts`, the test holds the exception to
// be exactly that and no more.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { areas, namedPaths } from "./helpers/architecture.ts";
import type { Area } from "./helpers/architecture.ts";
import { exportsOf, filesUnder, linesOf, readFile, resolveImport, ROOT, sourcesUnder } from "./helpers/source.ts";

/** The one exception of §4: `src/cli/wiring.ts` is one line that re-exports `deps` from a file of a later area. */
const WIRING = "src/cli/wiring.ts";
const WIRING_TARGET = "src/app/wiring.ts";
/** The public API: of no area, and the one file under `src` that re-exports them all. */
const API = "src/index.ts";

const AREAS: Area[] = areas();
/** Each area of §3 that has a folder under `src`, by that folder. */
const AREA_OF = new Map<string, Area>(AREAS.flatMap((area) => (area.src === null ? [] : [[area.src, area] as const])));

/** The area a file under `src` belongs to, by the first folder of its path; null for `src/index.ts` and for what is in no area's folder. */
function areaOf(file: string): Area | null {
  return AREA_OF.get(file.slice("src/".length).split("/")[0]) ?? null;
}

/** The files under `src` that an import of `file` names inside `folder`, resolved. */
function importsInto(file: string, folder: string): string[] {
  return (SOURCES.get(file)?.imports ?? []).flatMap((one) => {
    const target = resolveImport(file, one.specifier);
    return target !== null && (target === folder || target.startsWith(`${folder}/`)) ? [target] : [];
  });
}

const SOURCES = new Map(sourcesUnder("src").map((one) => [one.file, one.source]));

test("32. no file under src outside src/app imports src/modules; nothing outside src/app imports src/app, the one line of src/cli/wiring.ts aside", () => {
  const files = [...SOURCES.keys()];
  assert.ok(files.length > 100, `the files under src were read: ${files.length}`);
  // The kernel files are everything under `src` but `src/modules` and `src/app` (§4, rule 4): none imports a module.
  const kernel = files.filter((file) => !file.startsWith("src/modules/") && !file.startsWith("src/app/") && file !== API);
  assert.ok(kernel.length > 90);
  assert.deepEqual(kernel.filter((file) => importsInto(file, "src/modules").length > 0), [], "a kernel file imports no module");

  // And nothing outside `src/app` imports it: but the one line, and the public API, which only re-exports each area's index.
  assert.deepEqual(files.filter((file) => !file.startsWith("src/app/") && file !== API && importsInto(file, "src/app").length > 0), [WIRING]);
  assert.deepEqual(
    SOURCES.get(WIRING)?.imports.map((one) => [one.specifier, resolveImport(WIRING, one.specifier)]),
    [["../app/wiring.ts", WIRING_TARGET]],
    "the exception is one import, of the file the document names",
  );
  assert.deepEqual(
    SOURCES.get(WIRING)?.text.split("\n").filter((line) => line.trim() !== ""),
    ['export { deps } from "../app/wiring.ts";'],
    "and it is one line of code",
  );
});

test("33. a file of one area imports another area only through its index.ts, the one line of src/cli/wiring.ts aside", () => {
  const wrong: string[] = [];
  for (const [file, source] of SOURCES) {
    // The public API is of no area: what it may hold is test 36's to say.
    if (file === API) continue;
    const area = areaOf(file);
    for (const { specifier } of source.imports) {
      const target = resolveImport(file, specifier);
      // A bare name under `src` is node's own, or it is a dependency, and the kernel has none.
      if (target === null) {
        if (!specifier.startsWith("node:")) wrong.push(`${file} imports "${specifier}", which is neither node's nor a file`);
        continue;
      }
      if (!target.startsWith("src/")) {
        wrong.push(`${file} imports ${target}, which leaves src`);
        continue;
      }
      if (file === WIRING) {
        if (target !== WIRING_TARGET) wrong.push(`${file} imports ${target}: its one line names ${WIRING_TARGET} and nothing else`);
        continue;
      }
      const other = areaOf(target);
      if (area === null || other === null) wrong.push(`${file} is in the folder of no area, or imports what is in none: ${target}`);
      else if (area.name !== other.name && target !== `src/${other.src}/index.ts`) {
        wrong.push(`${file} (${area.name}) imports ${target}, which is not the index of ${other.name}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  // No area works around what it is not given with a dynamic import (§4, rule 3): the one import of a path made at run time is the loader of the company's modules.
  assert.deepEqual(
    [...SOURCES].filter(([, source]) => source.computed.length > 0).map(([file]) => file),
    ["src/app/loader.ts"],
  );
});

test("34. an area imports only areas of an earlier step (the table of §4), the one line of src/cli/wiring.ts aside", () => {
  const wrong: string[] = [];
  const seen = new Set<string>();
  for (const [file, source] of SOURCES) {
    if (file === API || file === WIRING) continue;
    const area = areaOf(file);
    if (area === null) continue;
    for (const { specifier } of source.imports) {
      const target = resolveImport(file, specifier);
      if (target === null || !target.startsWith("src/")) continue;
      const other = areaOf(target);
      if (other === null || other.name === area.name) continue;
      seen.add(`${area.name} → ${other.name}`);
      if (other.step >= area.step) wrong.push(`${file}: ${area.name} is of step ${area.step} and imports ${target} of ${other.name}, which is of step ${other.step}`);
    }
  }
  assert.deepEqual(wrong, []);
  // The rule was asked of a kernel that has such imports at all.
  assert.ok(seen.size >= 20, `the imports from one area to another that were looked at: ${seen.size}`);
  assert.ok([...seen].some((one) => one.startsWith("app → ")), "the composition root imports the areas of the steps before it");
  assert.equal([...seen].some((one) => one.endsWith(" → app")), false, "and no area of an earlier step imports the composition root");
});

test("35. no file under src has more than 400 lines", () => {
  const sizes = filesUnder("src").map((file) => ({ file, lines: linesOf(readFile(file)) }));
  assert.ok(sizes.length > 100);
  assert.deepEqual(sizes.filter((one) => one.lines > 400), []);
});

test("36. every export of every area's index.ts is an export of src/index.ts, and nothing else is; src/app/index.ts offers the five the document lists", async () => {
  // The areas with an index under `src`: the web-shell has static files alone, and none to export.
  const withIndex = AREAS.filter((area) => area.src !== null && existsSync(join(ROOT, "src", area.src as string, "index.ts")));
  assert.equal(withIndex.length, 12, "the twelve areas the public API re-exports, and the document was read as it is written");
  // Statically: what each area's index exports, its types with its values, is what the public API exports, and the public API adds none.
  const all = { values: new Set<string>(), types: new Set<string>() };
  for (const area of withIndex) {
    const exports = exportsOf(`src/${area.src}/index.ts`);
    for (const name of exports.values) all.values.add(name);
    for (const name of exports.types) all.types.add(name);
  }
  const api = exportsOf(API);
  assert.deepEqual([api.values, api.types], [[...all.values].sort(), [...all.types].sort()]);
  assert.deepEqual(api.values.length > 100, true, `the public API was read: ${api.values.length} names at run time, ${api.types.length} types`);
  // The public API is nothing but one `export *` for each area with a folder under src, in the order of §3.
  assert.deepEqual(
    SOURCES.get(API)?.text.split("\n").filter((line) => line.trim() !== ""),
    withIndex.map((area) => `export * from "./${area.src}/index.ts";`),
  );

  // As the modules are loaded: what each area's index has is what the public API has, and it has nothing besides.
  const loaded = async (file: string): Promise<string[]> => Object.keys(await import(pathToFileURL(join(ROOT, ...file.split("/"))).href)).sort();
  const ofAreas = new Set<string>();
  for (const area of withIndex) {
    const names = await loaded(`src/${area.src}/index.ts`);
    // What the text says the index exports is what it has once loaded: the reader missed no declaration.
    assert.deepEqual(names, exportsOf(`src/${area.src}/index.ts`).values, `${area.name}: its index as loaded and as read`);
    for (const name of names) ofAreas.add(name);
  }
  // A name that two areas export is exported by neither under `export *`: it would be lost here, and not read of any area.
  assert.deepEqual(await loaded(API), [...ofAreas].sort());

  // The composition root offers exactly what §7.13 lists, and nothing of what it keeps to itself.
  assert.deepEqual(await loaded("src/app/index.ts"), ["launcherProbe", "launcherStart", "launcherStop", "openApp", "startServe"]);
});

test("37. under src, Date.now( is in foundation's systemClock only; shell: true, execSync, execFileSync and spawnSync are nowhere; and no file names a program of the platform's shell", () => {
  const where = (pattern: RegExp): string[] => [...SOURCES].filter(([, source]) => pattern.test(source.code)).map(([file]) => file);
  assert.deepEqual(where(/Date\.now\(/), ["src/core/clock.ts"]);
  assert.match(SOURCES.get("src/core/clock.ts")?.code ?? "", /export function systemClock\(\): Clock \{\s+return \(\) => Date\.now\(\);/, "and there it is the system's clock, and nothing else");
  assert.deepEqual(where(/\bshell\s*:\s*true\b|\bexecSync\b|\bexecFileSync\b|\bspawnSync\b/), []);

  // A program of the platform's shell would be named by a file name with a word before `.cmd` or `.bat`, in a string: as an argument of a spawn or in a config. The two endings alone, as the message
  // that refuses them has them (§6.5.6), are no name. In a template, an expression counts as a word.
  const endings: [string, string][] = [...SOURCES].flatMap(([file, source]) => source.strings.filter((text) => /\.(cmd|bat)\b/i.test(text)).map((text) => [file, text] as const));
  assert.deepEqual(
    endings.filter(([, text]) => /[\w\x00]\.(cmd|bat)\b/i.test(text)).map(([file, text]) => `${file}: ${text}`),
    [],
    "no file names a program of the shell",
  );
  // What is there is the refusal of them: the two endings on their own, and the message that says them.
  assert.ok(endings.length >= 3);
  assert.ok(endings.every(([file, text]) => file === "src/transports/config.ts" && (text === ".cmd" || text === ".bat" || / a \.cmd or \.bat program /.test(text))));
});

test("38. no relative import under src and test ends in .js", () => {
  // TypeScript files only: the page's scripts are plain JavaScript for the browser, where a relative import names the file as it is served.
  const typescript = [...sourcesUnder("src"), ...sourcesUnder("test")].filter(({ file }) => /\.ts$/.test(file));
  assert.ok(typescript.length > 200, `the TypeScript files under src and test: ${typescript.length}`);
  assert.deepEqual(
    typescript.flatMap(({ file, source }) => source.imports.filter((one) => one.specifier.startsWith(".") && one.specifier.endsWith(".js")).map((one) => `${file}: "${one.specifier}"`)),
    [],
  );
  // And the scripts of the page are the only JavaScript under either: in no other folder would a `.js` be in its place.
  assert.deepEqual([...filesUnder("src"), ...filesUnder("test")].filter((file) => file.endsWith(".js") && !file.startsWith("src/web/")), []);
});

test("39. every path the Files tables of section 7 name is there, and every file under src is in the folder of one area of §3, or is src/index.ts", () => {
  const named = namedPaths();
  // Every area built up to this one names its files in a table: the document was read as it is written, and not in part.
  const built = AREAS.filter((area) => area.step <= (AREA_OF.get("app") as Area).step);
  assert.equal(built.length, 13);
  assert.deepEqual(built.filter((area) => !named.some((one) => one.area === area.name)).map((area) => area.name), []);
  // For this area the table is complete, in both ways: every file under src/app is a row, and no row names a file that is not there.
  assert.deepEqual(
    named.filter((one) => one.area === "app" && one.path.startsWith("src/app/")).map((one) => one.path).sort(),
    filesUnder("src/app"),
    "the Files table of §7.13 names each file of the composition root, and nothing else",
  );
  // A path with a wildcard may match nothing yet: the areas of a later step write their tests there. One without must be there.
  const there = (path: string): boolean => existsSync(join(ROOT, ...path.split("/")));
  assert.deepEqual(
    named.filter((one) => !one.path.includes("*") && !there(one.path)).map((one) => `${one.area}, line ${one.line}: ${one.path}`),
    [],
  );
  // Every file under `src` is in the folder of an area of §3, or is the public API.
  const folders = AREAS.flatMap((area) => (area.src === null ? [] : [`src/${area.src}`]));
  assert.deepEqual(
    filesUnder("src").filter((file) => file !== API && !folders.some((folder) => file.startsWith(`${folder}/`))),
    [],
  );
  // And each area with an index names it in its table: what rule 36 reads is what the document says is the door.
  for (const area of AREAS.filter((one) => one.src !== null && existsSync(join(ROOT, "src", one.src as string, "index.ts")))) {
    assert.ok(named.some((one) => one.area === area.name && one.path === `src/${area.src}/index.ts`), `${area.name} names its index`);
  }
});

test("40. tsconfig.json has erasableSyntaxOnly: true in its compilerOptions (§2.1, D37): the typecheck itself refuses an enum, a namespace and a parameter property", () => {
  const config = JSON.parse(readFile("tsconfig.json")) as { compilerOptions?: Record<string, unknown> };
  assert.equal(config.compilerOptions?.erasableSyntaxOnly, true);
  // With what else the typecheck needs to run the files as Node does: types are erased, and a relative import names its file.
  assert.deepEqual([config.compilerOptions?.verbatimModuleSyntax, config.compilerOptions?.allowImportingTsExtensions], [true, true]);
});
