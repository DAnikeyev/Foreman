// The reader of a source file (test/app/helpers/source.ts), on small samples: the structure tests read
// the kernel with it (§7.13, tests 32 to 38), so what it says of a file must be seen to be what is there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { filesUnder, linesOf, readSource, resolveImport, sourcesUnder } from "./helpers/source.ts";

test("a comment is taken out of the code, and what it says is not taken for what the file does", () => {
  const text = [
    "// Date.now( is never called below: the clock is the context's.",
    "const at = ctx.clock(); /* shell: true, execSync, spawnSync: */ const done = true;",
    "/**",
    " * A block comment over lines: execFileSync( is named here, and nowhere else.",
    " */",
    "export { at, done };",
    "",
  ].join("\n");
  const read = readSource(text);
  assert.equal(read.code.length, text.length, "offsets and line numbers stay those of the file");
  assert.doesNotMatch(read.code, /Date\.now\(|shell: true|execSync|spawnSync|execFileSync/);
  assert.deepEqual(
    read.code.split("\n").map((line) => line.replace(/\s+/g, " ").trim()),
    ["", "const at = ctx.clock(); const done = true;", "", "", "", "export { at, done };", ""],
    "the code stays where it was, a comment is a blank of the same length, and one over lines keeps its line breaks",
  );
  assert.equal(read.code.split("\n")[1].indexOf("const done"), text.split("\n")[1].indexOf("const done"), "what follows a comment on its line keeps its place");
});

test("a string, a template literal and a regular expression are told from code and from comments", () => {
  const text = [
    "const url = \"http://127.0.0.1:8787/#x\"; // a line comment after it",
    "const re = /^\\/\\/[^/]*\\/*(a|b)$/gi;",
    "const half = total / 2 / count;",
    "const said = `it said ${name} .cmd and ${`inner ${1 + 1}`} done`;",
    "const bare = 'it\\'s here'; /* a block with // inside and a \"quote\" */",
    "const RE2 = /\\u0000|\\./;",
    "",
  ].join("\n");
  const read = readSource(text);
  // The code keeps what divides and what names, and none of what the literals hold.
  assert.match(read.code, /const half = total \/ 2 \/ count;/, "a slash that divides divides");
  assert.match(read.code, /const url =\s+;/, "a string is a blank of its length");
  assert.match(read.code, /const said =\s+;/, "a template, its expressions with it, is not code");
  assert.match(read.code, /const bare =\s+; {2}/, "and a block comment after a string is a blank too");
  assert.doesNotMatch(read.code, /127\.0\.0\.1|inner|it said|u0000|\|\\\.|name/);
  // What the literals hold, in the order they close: each expression of a template is one NUL.
  assert.deepEqual(read.strings, ["http://127.0.0.1:8787/#x", "inner \x00", "it said \x00 .cmd and \x00 done", "it\\'s here"]);
});

test("the imports of a file are listed with what they name, and an import whose path is made at run time is told apart", () => {
  const text = [
    "import { readFileSync } from \"node:fs\";",
    "import type { Ctx } from \"../core/index.ts\";",
    "import \"./side-effect.ts\";",
    "import { openApp } from './app.ts';",
    "export * from \"./types.ts\";",
    "export { launcherStart } from \"./launcher.ts\";",
    "// import { gone } from \"./nowhere.ts\"; and in a string too: from \"./not-an-import.ts\"",
    "const later = await import(\"./later.ts\");",
    "const made = await import(pathToFileURL(file).href);",
    "const inTemplate = `import(\"./not-one.ts\")`;",
    "const what = from ? 1 : 2;",
    "const obj = { from: \"./a-key.ts\" };",
    "const inString = \"import('./not-this-one-either.ts')\";",
    "",
  ].join("\n");
  const read = readSource(text);
  assert.deepEqual(
    read.imports.map((one) => [one.specifier, one.dynamic]),
    [
      ["node:fs", false],
      ["../core/index.ts", false],
      ["./side-effect.ts", false],
      ["./app.ts", false],
      ["./types.ts", false],
      ["./launcher.ts", false],
      ["./later.ts", true],
    ],
    "what is in a comment or in a literal is no import",
  );
  assert.deepEqual(read.computed.map((at) => read.text.slice(at, at + 8)), ["import(p"], "the one import whose argument is not a literal");
  assert.equal(read.text.length, text.length, "the text keeps its length, with its strings");
});

test("a relative specifier is resolved to a file of the repository, and a bare name names none", () => {
  assert.equal(resolveImport("src/app/launcher.ts", "./spawn.ts"), "src/app/spawn.ts");
  assert.equal(resolveImport("src/app/launcher.ts", "../core/index.ts"), "src/core/index.ts");
  assert.equal(resolveImport("src/cli/wiring.ts", "../app/wiring.ts"), "src/app/wiring.ts");
  assert.equal(resolveImport("src/app/app.ts", "node:path"), null);
  assert.equal(resolveImport("test/app/helpers/desk-module.ts", "@danikeyev/foreman"), null);
});

test("the files of the repository are listed from its root with forward slashes, and each is read to its end", () => {
  const listed = filesUnder("src/app");
  assert.deepEqual(listed.filter((file) => file.includes("\\")), [], "forward slashes, on Windows too");
  assert.equal(listed.includes("src/app/index.ts"), true, "by path from the root of the repository");
  const read = sourcesUnder("src/app");
  assert.deepEqual(read.find((one) => one.file === "src/app/index.ts")?.source.imports.map((one) => one.specifier), ["./types.ts", "./app.ts", "./serve.ts", "./launcher.ts"]);
  // Every file ends in code, with the close of its last statement: had a literal been read as running on to the end, that would be a blank.
  for (const { file, source } of sourcesUnder("src")) {
    assert.match(source.code.trimEnd().slice(-1), /[;})\]]/, `${file} ends in code`);
    assert.equal(source.code.length > 0, true);
  }
  assert.deepEqual([linesOf(""), linesOf("a"), linesOf("a\n"), linesOf("a\nb\n")], [0, 1, 1, 2]);
});
