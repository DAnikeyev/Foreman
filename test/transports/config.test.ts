// transports.json (§6.5.6) read and checked: tests 3 and 4 of section 7.7. What is wrong is refused by
// a message that names the file, the transport and the field, and says what to give.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { closeCtx, openCtx } from "../../src/core/index.ts";
import { loadTransports } from "../../src/transports/index.ts";
import { configError } from "../core/helpers/check.ts";
import { makeWorld } from "../core/helpers/world.ts";
import type { World } from "../core/helpers/world.ts";

const FILE = "company/config/transports.json";

/** A company whose transports.json holds `transports`; no file when none is given. */
function world(t: TestContext, transports?: unknown): World {
  const made = makeWorld(transports === undefined ? {} : { transports });
  t.after(() => made.close());
  return made;
}

const at = (where: string): string => `${FILE}: ${where}`;

test("4. no transports.json: no headless transport", (t) => {
  const w = world(t);
  assert.deepEqual(loadTransports(w.ctx), []);
});

test("3. a file that is there and says nothing, or is no object: refused, with the file named", (t) => {
  const w = world(t, {});
  configError(() => loadTransports(w.ctx), at("transports is needed"));
  w.write("company/config/transports.json", "[]");
  configError(() => loadTransports(w.ctx), at("the file must hold a JSON object (got [])"));
  w.write("company/config/transports.json", JSON.stringify({ transports: [], other: 1 }));
  // The unknown field is said first: the shape of the rest is looked at after it.
  configError(() => loadTransports(w.ctx), at('unknown field "other": the fields are transports'));
  w.write("company/config/transports.json", JSON.stringify({ transports: ["cli"] }));
  configError(() => loadTransports(w.ctx), at('transports must be an object, one transport an entry and its id the key (got ["cli"])'));
  w.write("company/config/transports.json", "{ not json");
  configError(() => loadTransports(w.ctx), /^company\/config\/transports\.json: the file does not hold JSON \(/);
});

test("3. a transport that is no object, has a field nobody knows, an id of the wrong shape, or the id of the one that is built in", (t) => {
  const w = world(t);
  const refuse = (transports: unknown, message: string): void => {
    w.write("company/config/transports.json", JSON.stringify({ transports }));
    configError(() => loadTransports(w.ctx), message);
  };
  refuse({ cli: "node worker.js" }, at('transports.cli: must be an object with the fields title, command, concurrency, cwd, env (got "node worker.js")'));
  refuse({ cli: null }, at("transports.cli: must be an object with the fields title, command, concurrency, cwd, env (got null)"));
  refuse({ cli: { command: ["p"], timeout: 5 } }, at('transports.cli: unknown field "timeout": the fields are title, command, concurrency, cwd, env'));
  for (const id of ["My Cli", "1cli", "-cli", "cli_", "a b"]) {
    refuse({ [id]: { command: ["p"] } }, at(`transports.${id}: the id must match ^[a-z][a-z0-9-]*$: lower case letters, digits and dashes, and a letter first (got "${id}")`));
  }
  refuse(
    { bridge: { command: ["p"] } },
    at('transports.bridge: "bridge" is built in, and its workers come to the queue by themselves: give this transport another id'),
  );
  // The first wrong entry is the one said.
  refuse(
    { good: { command: ["p"] }, bad: {} },
    at("transports.bad.command is needed"),
  );
});

test("3. a command that is empty, is no array, holds no text, names no program, or is not there", (t) => {
  const w = world(t);
  const refuse = (command: unknown, message: string): void => {
    w.write("company/config/transports.json", JSON.stringify({ transports: { cli: { command } } }));
    configError(() => loadTransports(w.ctx), message);
  };
  refuse(undefined, at("transports.cli.command is needed"));
  refuse([], at('transports.cli.command: must hold at least the program, and its arguments after (got [])'));
  refuse("node worker.js", at('transports.cli.command: must be an array of strings, the program first and its arguments after (got "node worker.js")'));
  refuse(["p", 3], at("transports.cli.command[1]: must be a text (got 3)"));
  refuse(["p", null], at("transports.cli.command[1]: must be a text (got null)"));
  refuse(["   "], at('transports.cli.command[0]: must name the program to start (got "   ")'));
});

test("3. a .cmd or .bat program needs a shell, and Foreman never uses one: refused, with what to do instead", (t) => {
  const w = world(t);
  for (const program of ["tools/worker.cmd", "worker.bat", "C:/tools/Worker.CMD", " worker.Bat "]) {
    w.write("company/config/transports.json", JSON.stringify({ transports: { cli: { command: [program, "run"] } } }));
    configError(
      () => loadTransports(w.ctx),
      at('transports.cli.command: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs'),
    );
  }
});

test("3. an unknown {word} in a command: refused, with the argument and the placeholders there are", (t) => {
  const w = world(t);
  w.write(
    "company/config/transports.json",
    JSON.stringify({ transports: { cli: { command: ["{node}", "worker.ts", "--prompt", "{promptfile}"] } } }),
  );
  configError(
    () => loadTransports(w.ctx),
    at("transports.cli.command[3]: {promptfile} is not a placeholder: the placeholders are {node}, {root}, {promptFile}, {prompt}, {job}"),
  );
  // A brace that opens no word is a character of an argument, and is kept: the JSON an argument may hold, and a brace with a blank in it.
  const command = ["p", '{"mode":"fast"}', "{ node }", "{node.exe}", "{{job}}", "}", "{"];
  w.write("company/config/transports.json", JSON.stringify({ transports: { cli: { command } } }));
  assert.deepEqual(loadTransports(w.ctx)[0]?.command, command);
});

test("3. a concurrency out of range, a cwd that is no plain relative path, a title that says nothing, and an env that is not one of texts", (t) => {
  const w = world(t);
  const refuse = (entry: Record<string, unknown>, message: string): void => {
    w.write("company/config/transports.json", JSON.stringify({ transports: { cli: { command: ["p"], ...entry } } }));
    configError(() => loadTransports(w.ctx), message);
  };
  for (const value of [0, 9, -1, 2.5, "2", null]) {
    refuse({ concurrency: value }, at(`transports.cli.concurrency: must be a whole number from 1 to 8 (got ${JSON.stringify(value)})`));
  }
  for (const value of ["../out", "a\\b", "/abs", "C:/tools", "./tools", "tools/", ""]) {
    refuse(
      { cwd: value },
      at(`transports.cli.cwd: must be a path relative to the root, with forward slashes, no way up, no dot part and no drive (got ${JSON.stringify(value)})`),
    );
  }
  refuse({ title: "" }, at('transports.cli.title: must be a non-empty text (got "")'));
  refuse({ title: 5 }, at("transports.cli.title: must be a non-empty text (got 5)"));
  refuse({ env: [] }, at('transports.cli.env: must be an object from the names of environment variables to their values, as texts (got [])'));
  refuse({ env: "A=1" }, at('transports.cli.env: must be an object from the names of environment variables to their values, as texts (got "A=1")'));
  refuse({ env: { A: 1 } }, at("transports.cli.env.A: must be a text: the value the variable is given (got 1)"));
  refuse({ env: { A: null } }, at("transports.cli.env.A: must be a text: the value the variable is given (got null)"));
  refuse(
    { env: { "A=B": "1" } },
    at('transports.cli.env: must be an object whose keys are names of environment variables, none empty and none holding "=" (got {"A=B":"1"})'),
  );
  refuse(
    { env: { "": "1" } },
    at('transports.cli.env: must be an object whose keys are names of environment variables, none empty and none holding "=" (got {"":"1"})'),
  );
});

test("a file that is right: every field is given back, and the ones left out have their defaults, in the order of the file", (t) => {
  const w = world(t, {
    transports: {
      cli: { command: ["{node}", "worker.ts", "--prompt-file", "{promptFile}"] },
      night: {
        title: " Night program ",
        command: ["{node}", "worker.ts", "--job", "{job}", "--root", "{root}", "--prompt", "{prompt}"],
        concurrency: 4,
        cwd: "tools/work",
        env: { FOREMAN_NOTE: "from the file", EMPTY: "" },
      },
    },
  });
  const loaded = loadTransports(w.ctx);
  assert.deepEqual(
    loaded.map((one) => one.id),
    ["cli", "night"],
  );
  assert.deepEqual(loaded[0], { id: "cli", title: "cli", command: ["{node}", "worker.ts", "--prompt-file", "{promptFile}"], concurrency: 1, cwd: ".", env: {} });
  assert.deepEqual(loaded[1], {
    id: "night",
    title: "Night program",
    command: ["{node}", "worker.ts", "--job", "{job}", "--root", "{root}", "--prompt", "{prompt}"],
    concurrency: 4,
    cwd: "tools/work",
    env: { FOREMAN_NOTE: "from the file", EMPTY: "" },
  });
  // Read again after a change, as a process reads it at its start.
  w.write("company/config/transports.json", JSON.stringify({ transports: { cli: { command: ["p"], title: "By hand" } } }));
  assert.deepEqual(loadTransports(w.ctx).map((one) => [one.id, one.title, one.command]), [["cli", "By hand", ["p"]]]);
  // What was loaded is the file's own nothing: a caller may change a list without changing what the next read gives.
  loaded[0]?.command.push("changed");
  assert.deepEqual(loadTransports(w.ctx)[0]?.command, ["p"]);
});

test("the file is read from the path of the company: a `paths.state` of its own changes nothing, and the file is read at each call", (t) => {
  const w = makeWorld({ transports: { transports: { cli: { command: ["p"] } } }, company: { paths: { state: "state/elsewhere" } } });
  t.after(() => w.close());
  assert.deepEqual(loadTransports(w.ctx).map((one) => one.id), ["cli"]);
  // Another process on the same company: the same file, read for itself.
  const other = openCtx(w.root);
  try {
    assert.deepEqual(loadTransports(other).map((one) => one.id), ["cli"]);
    w.write("company/config/transports.json", JSON.stringify({ transports: { later: { command: ["q"] } } }));
    assert.deepEqual(loadTransports(other).map((one) => one.id), ["later"]);
  } finally {
    closeCtx(other);
  }
});
