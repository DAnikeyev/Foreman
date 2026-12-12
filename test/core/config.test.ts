// The company file and what is made of it: every field of §6.5.3 and its refusals, the placeholders
// of a command string, a JSON file, and the context of a company.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { closeCtx, fillCommand, loadCompany, now, openCtx, readJsonFile, systemClock } from "../../src/core/index.ts";
import type { Clock, CommandValues, CompanyConfig, Ctx } from "../../src/core/index.ts";
import { configError, failure, literal } from "./helpers/check.ts";
import { fakeClock } from "./helpers/clock.ts";
import { makeTempDir, removeDir } from "./helpers/world.ts";

const FILE = "company/config/company.json";
const AT = "company/config/company.json: ";

/** A root whose company file holds `content`; none when it is left out. */
function company(t: TestContext, content?: unknown): string {
  const root = makeTempDir("foreman-company-");
  if (content !== undefined) write(root, content);
  t.after(() => removeDir(root));
  return root;
}

/** The company of `root` once its file holds `content`, read at once. */
function read(root: string, content: unknown): CompanyConfig {
  return loadCompany((write(root, content), root));
}

function write(root: string, content: unknown): void {
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), typeof content === "string" ? content : JSON.stringify(content));
}

const DEFAULTS: CompanyConfig = {
  name: "the folder",
  tokenHeader: "X-Foreman-Token",
  ids: { run: "r-", job: "j-" },
  cli: "foreman",
  commands: {
    worker: "{cli} worker --as {worker}",
    next: "{cli} tick next --as {worker}",
    done: "{cli} tick done {job} --ok {file}",
    fail: '{cli} tick done {job} --fail "{reason}"',
    delegate: '{cli} task add {role} "{task}" --parent {job} --as {worker}',
  },
  server: { port: 8787 },
  paths: { state: "company/state", instructions: "company/config/instructions.md", automation: "company/config/automation.md" },
  limits: { promptChars: 16000, taskChars: 6000, reportBytes: 1048576, bodyBytes: 65536 },
  modules: [],
  routine: { pipeline: null },
};

test("29. no company.json: the defaults, and the name of the root folder", (t) => {
  const root = company(t);
  assert.deepEqual(loadCompany(root), { ...DEFAULTS, name: basename(root) });
  const empty = company(t, {});
  assert.deepEqual(loadCompany(empty), { ...DEFAULTS, name: basename(empty) }, "a file that is empty of fields is the defaults too");
});

test("a company file with every field: every value is read as it was given; with some: the others have their defaults", (t) => {
  const given: CompanyConfig = {
    name: "Desk",
    tokenHeader: "X-Desk-Token",
    ids: { run: "run", job: "job" },
    cli: "node ./foreman.ts",
    commands: {
      worker: "w {worker}",
      next: "n {worker}",
      done: "d {job} {file}",
      fail: "f {job}",
      delegate: "g {role} {task} {job} {worker}",
    },
    server: { port: 0 },
    paths: { state: "state", instructions: "rules.md", automation: "worker.md" },
    limits: { promptChars: 32000, taskChars: 12000, reportBytes: 2097152, bodyBytes: 131072 },
    modules: ["company/modules/desk.ts", "company/modules/extra.ts"],
    routine: { pipeline: "brief" },
  };
  assert.deepEqual(loadCompany(company(t, given)), given);
  // A blank around a name is not part of it.
  assert.equal(loadCompany(company(t, { name: "  Desk  ", cli: " foreman " })).name, "Desk");
  assert.equal(loadCompany(company(t, { cli: " foreman " })).cli, "foreman");
  assert.deepEqual(loadCompany(company(t, { name: "Desk", server: { port: 9000 }, ids: { job: "job" } })), {
    ...DEFAULTS,
    name: "Desk",
    server: { port: 9000 },
    ids: { run: "r-", job: "job" },
  });
  // The ends of every range are inside it.
  const ends = loadCompany(
    company(t, {
      name: "x".repeat(80),
      server: { port: 65535 },
      limits: { promptChars: 1000, taskChars: 100000, reportBytes: 1024, bodyBytes: 16777216 },
      ids: { run: "123456", job: "abcdef" },
      tokenHeader: "X-1",
    }),
  );
  assert.equal(ends.name.length, 80);
  assert.equal(ends.server.port, 65535);
  assert.deepEqual(ends.ids, { run: "123456", job: "abcdef" });
  assert.equal(ends.routine.pipeline, null, "null is a value: the first pipeline");
});

test("30. an unknown field: ConfigError with the file, the field and the list", (t) => {
  const root = makeTempDir("foreman-company-unknown-");
  t.after(() => removeDir(root));
  const cases: [given: unknown, message: string][] = [
    [{ name: "Desk", queue: { attempts: 4 } }, `${AT}unknown field "queue": the fields are name, tokenHeader, ids, cli, commands, server, paths, limits, modules, routine. What changes while the company runs is kept in the ledger and not in this file: change it with "settings set"`],
    [{ commands: { run: "x" } }, `${AT}commands: unknown field "run": the fields are worker, next, done, fail, delegate, wake`],
    [{ paths: { foo: "a" } }, `${AT}paths: unknown field "foo": the fields are state, instructions, automation`],
    [{ limits: { promptChars: 16000, budget: 5 } }, `${AT}limits: unknown field "budget": the fields are promptChars, taskChars, reportBytes, bodyBytes`],
    [{ ids: { run: "r-", job: "j-", tick: "t-" } }, `${AT}ids: unknown field "tick": the fields are run, job`],
    [{ server: { host: "0.0.0.0" } }, `${AT}server: unknown field "host": the fields are port`],
    [{ routine: { timer: "x" } }, `${AT}routine: unknown field "timer": the fields are pipeline`],
    ["[]", `${AT}the file must hold a JSON object (got [])`],
    ['"a company"', `${AT}the file must hold a JSON object (got "a company")`],
    ["null", `${AT}the file must hold a JSON object (got null)`],
  ];
  for (const [given, message] of cases) configError(() => read(root, given), message);
});

test("31. a field of the wrong shape: the message quotes what was given", (t) => {
  const root = makeTempDir("foreman-company-shape-");
  t.after(() => removeDir(root));
  const A_PATH = "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive";
  const cases: [given: unknown, message: string][] = [
    [{ name: 5 }, `${AT}name: must be a text of 1 to 80 characters (got 5)`],
    [{ name: "" }, `${AT}name: must be a text of 1 to 80 characters (got "")`],
    [{ name: "   " }, `${AT}name: must be a text of 1 to 80 characters (got "   ")`],
    [{ name: "x".repeat(81) }, `${AT}name: must be a text of 1 to 80 characters (got "${"x".repeat(81)}")`],
    [{ tokenHeader: "Token" }, `${AT}tokenHeader: must match ^X-[A-Za-z0-9-]+$ (got "Token")`],
    [{ tokenHeader: 5 }, `${AT}tokenHeader: must be a non-empty text (got 5)`],
    [{ ids: "r-" }, `${AT}ids: must be an object (got "r-")`],
    [{ ids: [] }, `${AT}ids: must be an object (got [])`],
    [{ ids: { run: "toolong" } }, `${AT}ids.run: must be 1 to 6 characters, each a letter, a digit or a dash (got "toolong")`],
    [{ ids: { job: "j!" } }, `${AT}ids.job: must be 1 to 6 characters, each a letter, a digit or a dash (got "j!")`],
    [{ cli: "" }, `${AT}cli: must be a non-empty text (got "")`],
    [{ cli: null }, `${AT}cli: must be a non-empty text (got null)`],
    // The wake command is the one command of the file that is started, and it is a list (§6.12); that its program is no script of a shell is said by the transports, where every command line is checked.
    [{ commands: { wake: "node wake.mjs" } }, `${AT}commands.wake: must be an array of strings, the program first and its arguments after (got "node wake.mjs")`],
    [{ commands: { wake: [] } }, `${AT}commands.wake: must hold at least the program, and its arguments after (got [])`],
    [{ commands: { wake: ["node", " "] } }, `${AT}commands.wake[1]: must be a non-empty text (got " ")`],
    [{ commands: { wake: ["node", 5] } }, `${AT}commands.wake[1]: must be a non-empty text (got 5)`],
    [{ server: { port: 70000 } }, `${AT}server.port: must be a whole number from 0 to 65535 (got 70000)`],
    [{ server: { port: -1 } }, `${AT}server.port: must be a whole number from 0 to 65535 (got -1)`],
    [{ server: { port: 8787.5 } }, `${AT}server.port: must be a whole number from 0 to 65535 (got 8787.5)`],
    [{ server: { port: "8787" } }, `${AT}server.port: must be a whole number from 0 to 65535 (got "8787")`],
    [{ server: 8787 }, `${AT}server: must be an object (got 8787)`],
    [{ paths: { state: "../out" } }, `${AT}paths.state: ${A_PATH} (got "../out")`],
    [{ paths: { state: "C:/state" } }, `${AT}paths.state: ${A_PATH} (got "C:/state")`],
    [{ paths: { instructions: null } }, `${AT}paths.instructions: ${A_PATH} (got null)`],
    [{ limits: { promptChars: 10 } }, `${AT}limits.promptChars: must be a whole number from 1000 to 200000 (got 10)`],
    [{ limits: { taskChars: 100001 } }, `${AT}limits.taskChars: must be a whole number from 100 to 100000 (got 100001)`],
    [{ limits: { reportBytes: 1023 } }, `${AT}limits.reportBytes: must be a whole number from 1024 to 67108864 (got 1023)`],
    [{ limits: { bodyBytes: 16777217 } }, `${AT}limits.bodyBytes: must be a whole number from 1024 to 16777216 (got 16777217)`],
    [{ modules: "company/modules/desk.ts" }, `${AT}modules: must be a list of paths (got "company/modules/desk.ts")`],
    [{ modules: ["/abs/x.ts"] }, `${AT}modules[0]: ${A_PATH} (got "/abs/x.ts")`],
    [{ modules: [5] }, `${AT}modules[0]: ${A_PATH} (got 5)`],
    [{ routine: { pipeline: 5 } }, `${AT}routine.pipeline: must be a non-empty text (got 5)`],
    [{ routine: { pipeline: "" } }, `${AT}routine.pipeline: must be a non-empty text (got "")`],
    [{ routine: "brief" }, `${AT}routine: must be an object (got "brief")`],
  ];
  for (const [given, message] of cases) configError(() => read(root, given), message);
});

test("32. ids.run that begins with ids.job: refused, and the other way round, and the two alike", (t) => {
  const root = makeTempDir("foreman-company-ids-");
  t.after(() => removeDir(root));
  const alike = "are too much alike: the starts of the run ids and of the job ids must differ, and neither may begin with the other";
  configError(() => read(root, { ids: { run: "j-x", job: "j-" } }), `${AT}ids.run: "j-x" and "j-" ${alike}`);
  configError(() => read(root, { ids: { run: "j-", job: "j-" } }), `${AT}ids.run: "j-" and "j-" ${alike}`);
  configError(() => read(root, { ids: { run: "r", job: "r-" } }), `${AT}ids.job: "r" and "r-" ${alike}`);
  assert.deepEqual(read(root, { ids: { run: "jr", job: "rj" } }).ids, { run: "jr", job: "rj" }, "a part in common is no beginning");
});

test("33. commands.done without {file}: refused", (t) => {
  const root = makeTempDir("foreman-company-commands-");
  t.after(() => removeDir(root));
  const needs = (name: string, placeholder: string, what: string, template: string): string =>
    `${AT}commands.${name}: the template needs {${placeholder}}, ${what}: put it in (got ${JSON.stringify(template)})`;
  const cases: [commands: Record<string, unknown>, message: string][] = [
    [{ done: "{cli} tick done {job} --ok" }, needs("done", "file", "the path of the file", "{cli} tick done {job} --ok")],
    [{ done: "{cli} tick done --ok {file}" }, needs("done", "job", "the id of the job", "{cli} tick done --ok {file}")],
    [{ worker: "{cli} worker" }, needs("worker", "worker", "the name of the worker", "{cli} worker")],
    [{ next: "{cli} tick next" }, needs("next", "worker", "the name of the worker", "{cli} tick next")],
    [{ fail: '{cli} tick done --fail "{reason}"' }, needs("fail", "job", "the id of the job", '{cli} tick done --fail "{reason}"')],
    [{ delegate: '{cli} task add {role} "{task}" --as {worker}' }, needs("delegate", "job", "the id of the parent job", '{cli} task add {role} "{task}" --as {worker}')],
    [{ delegate: '{cli} task add "{task}" --parent {job} --as {worker}' }, needs("delegate", "role", "the id of the role", '{cli} task add "{task}" --parent {job} --as {worker}')],
    [{ next: "" }, `${AT}commands.next: must be a non-empty text (got "")`],
    [{ done: 5 }, `${AT}commands.done: must be a non-empty text (got 5)`],
    [{ done: "{cli} tick done {job} --ok {path}" }, `${AT}commands.done: {path} is not a placeholder: the placeholders are {cli}, {worker}, {job}, {file}, {reason}, {role}, {task}`],
  ];
  for (const [commands, message] of cases) configError(() => read(root, { commands }), message);
  // The brace of an automation prompt, which is double, is no placeholder of a command.
  configError(
    () => read(root, { commands: { done: "{cli} tick done {{job}} --ok {file}" } }),
    /commands\.done: ".*" has a brace that opens no placeholder: the placeholders are \{cli\}, \{worker\}, \{job\}, \{file\}, \{reason\}, \{role\}, \{task\}$/,
  );
  assert.equal(
    read(root, { commands: { done: "foreman tick done {job} --ok {file} --as {worker}" } }).commands.done,
    "foreman tick done {job} --ok {file} --as {worker}",
    "a template may leave {cli} out, and hold more placeholders than it needs",
  );
});

test("34. fillCommand fills every placeholder; {worker} and {reason} have their defaults; an unknown {word} is refused", () => {
  const where = "company/config/company.json: commands.delegate";
  assert.equal(
    fillCommand('{cli} task add {role} "{task}" --parent {job} --as {worker}', { cli: "foreman", role: "researcher", task: "Write the report.", job: "j-7", worker: "ann" }, where),
    'foreman task add researcher "Write the report." --parent j-7 --as ann',
  );
  assert.equal(fillCommand('{cli} tick done {job} --fail "{reason}"', { cli: "f", job: "j-1", reason: "too long" }, where), 'f tick done j-1 --fail "too long"');
  assert.equal(fillCommand("{cli} tick next --as {worker}", { cli: "f" }, where), "f tick next --as <your worker name>");
  assert.equal(fillCommand("{cli} tick done --fail {reason}", { cli: "f" }, where), "f tick done --fail the reason, in one line");
  assert.equal(fillCommand("foreman version", { cli: "f" }, where), "foreman version", "a template without a placeholder");
  // A value goes in as it is, and is not read again for placeholders of its own.
  assert.equal(fillCommand("{cli} run {worker}", { cli: "f", worker: "{job}" }, where), "f run {job}");

  configError(
    () => fillCommand("{cli} run {pipeline}", { cli: "f" }, where),
    `${where}: {pipeline} is not a placeholder: the placeholders are {cli}, {worker}, {job}, {file}, {reason}, {role}, {task}`,
  );
  configError(() => fillCommand("{{cli}} run", { cli: "f" }, where), /has a brace that opens no placeholder/);
  configError(() => fillCommand("run }", { cli: "f" }, where), /has a brace that opens no placeholder/);
  configError(() => fillCommand("{cli} tick done {job} --ok {file}", { cli: "f", job: "j-1" }, where), `${where}: {file} has no value: the command cannot be filled, so give a file`);
  configError(() => fillCommand("{cli} x", {} as CommandValues, where), `${where}: {cli} has no value: the command cannot be filled, so give a cli`);
});

test("35. readJsonFile of a missing file gives {}; of text that is not JSON, ConfigError with the file", (t) => {
  const root = makeTempDir("foreman-json-");
  t.after(() => removeDir(root));
  const file = join(root, "roles.json");
  assert.deepEqual(readJsonFile(file, "company/config/roles.json"), {});
  assert.deepEqual(readJsonFile(join(root, "no-such-folder", "roles.json"), "company/config/roles.json"), {}, "a folder that is not there is a file that is not there");
  writeFileSync(file, "{ not json");
  configError(
    () => readJsonFile(file, "company/config/roles.json"),
    /^company\/config\/roles\.json: the file does not hold JSON \(.+\): make it a JSON object, or remove it to use the defaults$/,
  );
  writeFileSync(file, "");
  configError(() => readJsonFile(file, "company/config/roles.json"), /the file does not hold JSON \(Unexpected end of JSON input\)/);
  // An editor of Windows writes a byte order mark before the text: it names the encoding and is no JSON.
  writeFileSync(file, '\uFEFF{"roles":[]}');
  assert.deepEqual(readJsonFile(file, "company/config/roles.json"), { roles: [] });
  writeFileSync(file, "[1, 2]");
  assert.deepEqual(readJsonFile(file, "where"), [1, 2], "the JSON as it is, whatever its shape: the caller says what shape it needs");
  writeFileSync(file, "null");
  assert.equal(readJsonFile(file, "where"), null);
  configError(() => readJsonFile(root, "company/config/company.json"), /^company\/config\/company\.json: the file cannot be read \(.+\): check that this user may read it$/);
});

test("36. openCtx on a folder without company/ makes the state folder and the ledger", (t) => {
  const root = makeTempDir("foreman-open-");
  const opened: Ctx[] = [];
  const open = (options?: { clock?: Clock }): Ctx => {
    const ctx = openCtx(root, options);
    opened.push(ctx);
    return ctx;
  };
  t.after(async () => {
    // Wherever the test stopped: Windows removes no file that is still open.
    for (const ctx of opened) closeCtx(ctx);
    await removeDir(root);
  });
  const clock = fakeClock();
  const ctx = open({ clock: clock.now });
  assert.equal(ctx.root, root, "the root is absolute and real");
  assert.equal(ctx.clock, clock.now);
  assert.equal(now(ctx), "2026-01-15T09:00:00.000Z");
  assert.equal(ctx.paths.ledger, join(root, "company", "state", "foreman.db"));
  assert.equal(existsSync(ctx.paths.ledger), true);
  assert.equal(ctx.ledger.schemaVersion, 1);
  assert.equal(ctx.company.name, basename(root));
  assert.deepEqual(readdirSync(join(root, "company")), ["state"], "and nothing else is written for a company that has no file");
  closeCtx(ctx);

  // With a company file: what it says.
  write(root, { name: "Desk", paths: { state: "state" }, server: { port: 0 } });
  const desk = open({ clock: clock.now });
  assert.equal(desk.company.name, "Desk");
  assert.equal(desk.company.server.port, 0);
  assert.equal(desk.paths.ledger, join(root, "state", "foreman.db"));
  assert.equal(existsSync(desk.paths.ledger), true);
  closeCtx(desk);
  // Without a clock given, the clock of the machine.
  const machine = open();
  assert.equal(typeof machine.clock(), "number");
  assert.ok(Math.abs(machine.clock() - systemClock()()) < 1000, "the time of the machine, and no other");
  closeCtx(machine);

  // A root that is not there, or that is not a folder, makes no company anywhere.
  failure(() => openCtx(join(root, "nope")), "root.missing", /there is no folder ".+[\\/]nope": give the folder of the company with --root, or make the folder first$/);
  assert.equal(existsSync(join(root, "nope")), false);
  writeFileSync(join(root, "a-file"), "");
  failure(
    () => openCtx(join(root, "a-file")),
    "root.missing",
    new RegExp(`^"${literal(join(root, "a-file"))}" is not a company folder: it is not a folder\\. Give the folder of the company with --root$`),
  );
});
