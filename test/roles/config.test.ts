// roles.json (§6.5.4): the kernel knows no role, and the file is where every role comes from. No file
// is no role, and the rest of the company stands. A file that cannot work is refused before anybody
// waits for it, naming the role, the field and what to give. A charter that is not on the disk is
// refused where a prompt would name it.
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { buildTaskPrompt, buildTickPrompt, createRoles, roleViews } from "../../src/roles/index.ts";
import { loadTransports } from "../../src/transports/index.ts";
import { configError, refusal } from "../core/helpers/check.ts";
import { rig, rolesFile, section, tickSpec } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

type File = ReturnType<typeof rolesFile>;
const FILE = "company/config/roles.json";
const AT = `${FILE}: roles[0]`;
/** The same place as a regular expression writes it. */
const SPOT = "company/config/roles\\.json: roles\\[0\\]";
const FIELDS = "id, name, purpose, charter, defaultTask, writes, commands, rules, manages, scheduleDefault, transport";

/** A rig whose roles file is the company's with one change made to it. */
function changed(t: TestContext, change: (file: File) => void, company?: Record<string, unknown>): Rig {
  const r = rig(t, { world: { company } });
  const file = rolesFile();
  change(file);
  r.world.write(FILE, JSON.stringify(file));
  return r;
}

const read = (r: Rig): unknown => createRoles(r.world.ctx).list();

/** The file with one change is refused when it is read, with the message. */
function refused(t: TestContext, change: (file: File) => void, message: string | RegExp, company?: Record<string, unknown>): void {
  configError(() => read(changed(t, change, company)), message);
}

test("1. no roles.json: no roles, and the rest of the company stands", (t) => {
  const r = rig(t, { world: { roles: undefined } });
  const roles = createRoles(r.world.ctx);
  assert.deepEqual(roles.list(), []);
  assert.deepEqual(roles.manages("editor"), []);
  assert.deepEqual(roles.managedBy("writer"), []);
  refusal(() => roles.get("researcher"), 404, 'no role "researcher": the roles are none');
  // A file with no role in it is the same.
  r.world.write(FILE, '{"roles":[]}');
  assert.deepEqual(roles.list(), []);
  // A file that is there and says nothing is not an empty file: it is wrong, and it says what to give.
  r.world.write(FILE, "{}");
  configError(() => roles.list(), `${FILE}: roles is needed`);
  // Not JSON at all: the file is named, and not silently empty.
  r.world.write(FILE, "{ not json");
  configError(() => roles.list(), RegExp(`${FILE}: the file does not hold JSON`));
});

test("2. a role that cannot work is refused, naming the role, the field and what to give", (t) => {
  refused(t, (file) => delete file.roles[1].rules, `${FILE}: roles[1].rules is needed`);
  refused(t, (file) => void (file.roles[0].task = ["Do it."]), `${AT}: unknown field "task": the fields are ${FIELDS}`);
  refused(t, (file) => void ((file as Record<string, unknown>).about = "what this holds"), `${FILE}: unknown field "about": the fields are roles`);

  refused(t, (file) => void (file.roles[2].id = "researcher"), `${FILE}: roles[2].id: "researcher" is in the file twice`);
  for (const id of ["Researcher", "1researcher", "-researcher", "researcher_x", "a".repeat(41), ""]) {
    refused(t, (file) => void (file.roles[0].id = id), `${AT}.id: must be 1 to 40 letters, digits or dashes in lower case, and begin with a letter (got ${JSON.stringify(id)})`);
  }

  const what = "must be a path relative to the root, with forward slashes, no way up, no dot part and no drive, or null for a role without one";
  for (const charter of ["C:/elsewhere/charter.md", "company/../charter.md", "/abs/charter.md", "company\\charter.md", "company/roles/x/<job>.md"]) {
    refused(t, (file) => void (file.roles[0].charter = charter), `${AT}.charter: ${what} (got ${JSON.stringify(charter)})`);
  }
  refused(t, (file) => void (file.roles[0].charter = 5), `${AT}.charter: ${what} (got 5)`);

  refused(
    t,
    (file) => void ((file.roles[0].writes as { path: string }[])[0].path = "company/reports/researcher/today.md"),
    RegExp(`${SPOT}\\.writes\\[0\\]\\.path: the first write is the report, and its path must hold <job>, so that two jobs never share a report`),
  );

  refused(t, (file) => void (file.roles[1].manages = ["nobody"]), `${FILE}: roles[1].manages[0]: there is no role "nobody" in this file: the roles are researcher, editor, writer`);
  refused(t, (file) => void (file.roles[1].manages = ["editor"]), `${FILE}: roles[1].manages[0]: a role does not manage itself: name other roles of this file`);
  refused(t, (file) => void (file.roles[1].manages = ["writer", "writer"]), `${FILE}: roles[1].manages[1]: "writer" is granted twice`);

  refused(t, (file) => void (file.roles[0].scheduleDefault = { kind: "daily" }), `${AT}.scheduleDefault: time is needed`);
  refused(t, (file) => void (file.roles[0].scheduleDefault = { mode: "off" }), `${AT}.scheduleDefault: unknown field "mode": the fields are kind, everyMinutes, time, weekday, at`);
  refused(t, (file) => void (file.roles[0].scheduleDefault = "daily"), RegExp(`${SPOT}\\.scheduleDefault: the spec must be an object with a "kind"`));
  refused(t, (file) => void (file.roles[0].scheduleDefault = { kind: "interval", everyMinutes: 14 }), RegExp(`${SPOT}\\.scheduleDefault: everyMinutes must be a whole number from 15`));

  // The rest of the shape of a role.
  refused(t, (file) => void (file.roles[0].name = "n".repeat(61)), `${AT}.name: must be a text of 1 to 60 characters (got ${JSON.stringify("n".repeat(61))})`);
  refused(t, (file) => void (file.roles[0].name = " "), `${AT}.name: must be a text of 1 to 60 characters (got " ")`);
  refused(t, (file) => void (file.roles[0].purpose = "One line,\nanother"), `${AT}.purpose: must be one line of 1 to 300 characters (got "One line,\\nanother")`);
  refused(t, (file) => void (file.roles[0].purpose = "p".repeat(301)), RegExp(`${SPOT}\\.purpose: must be one line of 1 to 300 characters`));
  refused(t, (file) => void (file.roles[0].defaultTask = "Do it."), `${AT}.defaultTask: must be an array of 0 to 80 lines: the default task, one line each, none empty (got "Do it.")`);
  refused(t, (file) => void (file.roles[0].defaultTask = ["Do it.", ""]), `${AT}.defaultTask[1]: must be a non-empty text (got "")`);
  refused(t, (file) => void (file.roles[0].writes = []), `${AT}.writes: must be an array of 1 to 20 entries of { path, shape }, the report first (got [])`);
  refused(t, (file) => void (file.roles[0].writes = "a.md"), `${AT}.writes: must be an array of 1 to 20 entries of { path, shape }, the report first (got "a.md")`);
  refused(t, (file) => void ((file.roles[0].writes as Record<string, unknown>[])[0].kind = "report"), `${AT}.writes[0]: unknown field "kind": the fields are path, shape`);
  refused(t, (file) => void delete (file.roles[0].writes as Record<string, unknown>[])[0].shape, `${AT}.writes[0].shape is needed`);
  refused(t, (file) => void ((file.roles[0].writes as { shape: string }[])[0].shape = " "), `${AT}.writes[0].shape: must say in words what the file holds (got " ")`);
  refused(t, (file) => void delete (file.roles[0].writes as Record<string, unknown>[])[0].path, `${AT}.writes[0].path is needed`);
  refused(t, (file) => void ((file.roles[0].writes as { path: string; shape: string }[])[1] = { path: "../outside.md", shape: "Out" }), `${AT}.writes[1].path: must be a path relative to the root, with forward slashes, no way up, no dot part and no drive (got "../outside.md")`);
  refused(t, (file) => void (file.roles[1].commands = "node --version"), `${FILE}: roles[1].commands: must be an array of 0 to 30 commands, none empty (got "node --version")`);
  refused(t, (file) => void (file.roles[1].commands = ["node --version", ""]), `${FILE}: roles[1].commands[1]: must be a non-empty text (got "")`);
  refused(t, (file) => void (file.roles[0].rules = [""]), `${AT}.rules[0]: must be a non-empty text (got "")`);
  refused(t, (file) => void (file.roles[0].manages = "writer"), `${AT}.manages: must be an array of the ids of roles of this file (got "writer")`);

  // The file itself.
  const shapes: [unknown, string][] = [
    [["x"], `${FILE}: the file must hold a JSON object (got ["x"])`],
    [{ roles: "researcher" }, `${FILE}: roles must be an array, one role per entry (got "researcher")`],
    [{ roles: ["x"] }, `${FILE}: roles[0]: must be an object with the ten fields of a role (got "x")`],
    [{ roles: [null] }, `${FILE}: roles[0]: must be an object with the ten fields of a role (got null)`],
  ];
  for (const [content, message] of shapes) {
    const r = rig(t);
    r.world.write(FILE, JSON.stringify(content));
    configError(() => read(r), message);
  }
});

test("2b. a role that can work comes back as it was written, and a fresh copy every time", (t) => {
  const rules = Array.from({ length: 30 }, (_, index) => `Rule ${index}.`);
  const id = "a".padEnd(40, "-");
  const r = changed(t, (file) => {
    Object.assign(file.roles[0], {
      id,
      charter: null,
      purpose: "p".repeat(300),
      defaultTask: [],
      commands: ["a {worker} and a $HOME are only text", "npm test"],
      rules,
      manages: ["editor", "writer"],
    });
    (file.roles[0].writes as unknown[]).push({ path: "company/notes/<day>/<day>-<job>-of-<role>.md", shape: "Notes" }, { path: "company/notes/fixed.txt", shape: "Fixed" });
  });
  const written = rolesFile();
  Object.assign(written.roles[0], { id, charter: null, purpose: "p".repeat(300), defaultTask: [], commands: ["a {worker} and a $HOME are only text", "npm test"], rules, manages: ["editor", "writer"] });
  (written.roles[0].writes as unknown[]).push({ path: "company/notes/<day>/<day>-<job>-of-<role>.md", shape: "Notes" }, { path: "company/notes/fixed.txt", shape: "Fixed" });
  const roles = createRoles(r.world.ctx);
  assert.deepEqual(roles.list(), written.roles);
  assert.deepEqual(roles.get(id), written.roles[0]);
  assert.deepEqual(roles.manages(id), ["editor", "writer"]);
  assert.deepEqual(roles.manages("nobody"), []);
  assert.deepEqual(roles.managedBy("writer"), [id, "editor"], "in the order of the file");
  assert.deepEqual(roles.managedBy("editor"), [id]);
  assert.deepEqual(roles.managedBy("researcher"), [], "a role nobody knows was granted nothing");
  // What a caller holds is its own copy: the file is not changed through it.
  const held = roles.list();
  held[0].rules.length = 0;
  held.pop();
  assert.equal(roles.list()[0].rules.length, 30);
  assert.equal(roles.list().length, 3);
});

test("a role may name its transport: the bridge, or an id of transports.json, kept as it was written; one that is not registered is refused with the file, the role and the field (§6.12)", (t) => {
  const TRANSPORTS = "company/config/transports.json";
  const what = `must be "bridge" or the id of an entry of ${TRANSPORTS}`;
  const notRegistered = (role: number, id: string, ids: string): string =>
    `${FILE}: roles[${role}].transport: "${id}" is not a transport that is registered: name "bridge" or an id of ${TRANSPORTS}, whose ids are ${ids}`;
  const two = {
    "review-cli": { command: ["{node}", "company/workers/review.mjs", "{promptFile}"] },
    "local-writer": { title: "Local writer", command: ["writer", "{promptFile}"] },
  };
  /** The company with its roles file changed, and the two transports written. */
  const withTransports = (change: (file: File) => void): Rig => {
    const made = changed(t, change);
    made.world.write(TRANSPORTS, JSON.stringify({ transports: two }));
    return made;
  };
  const named = changed(t, (file) => {
    file.roles[0].transport = "review-cli";
    file.roles[1].transport = "bridge";
  });
  // With no transports.json the bridge is the only transport there is.
  configError(() => read(named), notRegistered(0, "review-cli", "none"));
  named.world.write(TRANSPORTS, JSON.stringify({ transports: two }));
  const roles = createRoles(named.world.ctx);
  assert.deepEqual([roles.get("researcher").transport, roles.get("editor").transport, "transport" in roles.get("writer")], ["review-cli", "bridge", false], "a role that names none comes back without the field");
  assert.deepEqual(roleViews(named.world.ctx, named.queue, named.timers).map((role) => role.transport), ["review-cli", "bridge", null], "and the page is told null where none is named");

  // What is wrong: each refused with the file, the role and the field.
  configError(() => read(withTransports((file) => void (file.roles[2].transport = "claude"))), notRegistered(2, "claude", "review-cli, local-writer"));
  for (const bad of ["Review CLI", "", "review_cli", 7, null]) {
    configError(() => read(withTransports((file) => void (file.roles[0].transport = bad))), `${AT}.transport: ${what} (got ${JSON.stringify(bad)})`);
  }
  // A transports.json that is not JSON is refused by its own message, where the role names a transport of it.
  const broken = changed(t, (file) => void (file.roles[0].transport = "review-cli"));
  broken.world.write(TRANSPORTS, "{ not json");
  configError(() => read(broken), RegExp(`^${TRANSPORTS.replaceAll(".", "\\.")}: the file does not hold JSON`));

  // roles.json is read at every use, and the ids of transports.json with it whenever a role names a transport (§6.5.1, D43): a transport that comes to transports.json is named well from then on, and one that leaves it is refused.
  const late = changed(t, (file) => void (file.roles[0].transport = "late-cli"));
  configError(() => read(late), notRegistered(0, "late-cli", "none"));
  late.world.write(TRANSPORTS, JSON.stringify({ transports: { "late-cli": two["local-writer"] } }));
  assert.equal(createRoles(late.world.ctx).get("researcher").transport, "late-cli");
  late.world.write(TRANSPORTS, JSON.stringify({ transports: {} }));
  configError(() => read(late), notRegistered(0, "late-cli", "none"));

  // A transports.json that is there and is not as its reader requires it is refused as its reader refuses it: the fault is named where it is, and not as a role that names none.
  for (const [text, said] of [
    ["{}", "transports is needed"],
    [JSON.stringify({ transports: [] }), "transports must be an object, one transport an entry and its id the key"],
  ] as const) {
    late.world.write(TRANSPORTS, text);
    const ofRoles = configError(() => read(late), `${TRANSPORTS}: ${said}`).message;
    // What the reader of transports says of the file, the reader of roles says too: the two never disagree on what is wrong.
    const ofTransports = configError(() => loadTransports(late.world.ctx), new RegExp(`^${TRANSPORTS.replaceAll(".", "\\.")}: ${said}`)).message;
    assert.ok(ofTransports.startsWith(ofRoles), `the roles read says what the transports read says (${ofRoles})`);
  }
  // With no role naming a transport the ids are not read at all: a file that is wrong there is for the next start to say.
  const plain = rig(t);
  plain.world.write(TRANSPORTS, "{}");
  assert.equal(createRoles(plain.world.ctx).list().length, 3);
});

test("3. get of a role nobody knows: 404, with the roles there are", (t) => {
  const r = rig(t);
  refusal(() => r.roles.get("nobody"), 404, 'no role "nobody": the roles are researcher, editor, writer');
  assert.equal(r.roles.get("writer").name, "Writer");
  r.world.write(FILE, '{"roles":[]}');
  refusal(() => r.roles.get("researcher"), 404, 'no role "researcher": the roles are none');
});

test("13. a charter whose file is not there: ConfigError names it", (t) => {
  const r = rig(t);
  const charter = "company/roles/researcher/charter.md";
  const gone = `company/config/roles.json: the charter of the role "researcher" is not there: "${charter}" is no file under the company folder. Give the path of the role's markdown file, or null for a role without one`;
  // The file still reads, and the role is listed with the charter it names: what is on the disk is looked at where a prompt names it.
  const role = r.roles.get("researcher");
  rmSync(r.file(charter));
  assert.equal(r.roles.get("researcher").charter, charter);
  assert.equal(roleViews(r.world.ctx, r.queue, r.timers)[0].charter, charter);
  // A task of the role is refused before anything is written.
  configError(() => r.task(), gone);
  assert.deepEqual(r.queue.list(), []);
  assert.deepEqual(r.messages(), []);
  configError(() => buildTaskPrompt(r.world.ctx, role, { id: "j-9", title: "A task", lines: ["Do it."], parent: null }), gone);
  // A tick names the charter too (§6.6.3), and is refused the same way.
  configError(() => buildTickPrompt(r.world.ctx, role, tickSpec(), { runId: "r-1", jobId: "j-9" }), gone);
  // A role whose charter is none goes on working, and the refusal spent no id.
  assert.equal(r.task("writer").id, "j-1");
  // A folder where the charter should be is no charter.
  mkdirSync(r.file(charter), { recursive: true });
  configError(() => r.task(), gone);
});

test("27. a role's list over its cap: refused when roles.json is read, with roles[i].rules and the numbers", (t) => {
  refused(t, (file) => void (file.roles[0].rules = Array.from({ length: 31 }, (_, index) => `Rule ${index}.`)), `${AT}.rules: 31 lines; the most is 30`);
  refused(t, (file) => void (file.roles[1].commands = Array.from({ length: 31 }, () => "node --version")), `${FILE}: roles[1].commands: 31 lines; the most is 30`);
  refused(t, (file) => void ((file.roles[0].writes as unknown[]).push(...Array.from({ length: 20 }, (_, index) => ({ path: `company/notes/${index}.txt`, shape: "Notes" })))), `${AT}.writes: 21 lines; the most is 20`);
  refused(t, (file) => void (file.roles[0].defaultTask = Array.from({ length: 81 }, () => "Line.")), `${AT}.defaultTask: 81 lines; the most is 80`);
  // The default task is the text of a task: held to what a text may hold (§6.6.7), here in a company that allows a hundred characters.
  refused(t, (file) => void (file.roles[0].defaultTask = ["x".repeat(60), "y".repeat(50)]), `${AT}.defaultTask: the default task is 111 characters in 2 lines; the most is 100 characters in 80 lines: make it shorter`, { limits: { taskChars: 100 } });
  refused(t, (file) => void (file.roles[0].defaultTask = ["x".repeat(101)]), `${AT}.defaultTask: the default task is 101 characters in 1 lines; the most is 100 characters in 80 lines: make it shorter`, { limits: { taskChars: 100 } });
  const r = changed(t, (file) => void (file.roles[0].defaultTask = ["x".repeat(60), "y".repeat(39)]), { limits: { taskChars: 100 } });
  assert.equal(createRoles(r.world.ctx).get("researcher").defaultTask.join("\n").length, 100, "the cap itself is allowed");
});

test("29. <run> in a write path, and a placeholder in a line of text: refused with the messages of §6.5.4", (t) => {
  refused(t, (file) => void ((file.roles[0].writes as unknown[]).push({ path: "company/runs/<run>/draft.md", shape: "The draft" })), `${AT}.writes[1].path: <run> stands for a run, and a task has none`);
  const never = "is filled in a path, never in a line of text: name the file in writes or in reads";
  for (const word of ["day", "job", "role", "run"]) {
    refused(t, (file) => void (file.roles[0].defaultTask = [`Write the report of <${word}>.`]), `${AT}.defaultTask[0]: <${word}> ${never}`);
    refused(t, (file) => void (file.roles[0].rules = ["Never invent.", `One rule a <${word}>.`]), `${AT}.rules[1]: <${word}> ${never}`);
    refused(t, (file) => void (file.roles[1].commands = ["node --version", `node check.<${word}>.js`]), `${FILE}: roles[1].commands[1]: <${word}> ${never}`);
    refused(t, (file) => void ((file.roles[0].writes as { shape: string }[])[0].shape = `The report of <${word}>`), `${AT}.writes[0].shape: <${word}> ${never}`);
  }
  // The name of a role is the title of its default tasks, and its purpose is shown as it is written: a placeholder in either is refused too.
  refused(t, (file) => void (file.roles[0].name = "Writer of the <job>"), `${AT}.name: <job> ${never}`);
  refused(t, (file) => void (file.roles[0].purpose = "Writes what the <role> is told."), `${AT}.purpose: <role> ${never}`);
  // A word nobody fills is no placeholder either, and the message says which are.
  refused(t, (file) => void ((file.roles[0].writes as unknown[]).push({ path: "company/reports/<week>.md", shape: "A week" })), `${AT}.writes[1].path: "<week>" is not a placeholder: a path may hold <day>, <job> and <role> (got "company/reports/<week>.md")`);
  refused(t, (file) => void (file.roles[0].charter = "company/roles/researcher/<job>.md"), RegExp(`${SPOT}\\.charter: must be a path relative to the root`));
  // In a path the three are right, as often as they are named.
  const r = changed(t, (file) => void ((file.roles[0].writes as unknown[]).push({ path: "company/notes/<day>/<job>-<job>-<role>/<role>.txt", shape: "Notes" })));
  assert.equal(createRoles(r.world.ctx).get("researcher").writes[1].path, "company/notes/<day>/<job>-<job>-<role>/<role>.txt");
});

test("30. a writes path that is paths.instructions: refused when roles.json is read", (t) => {
  refused(t, (file) => void ((file.roles[0].writes as unknown[]).push({ path: "company/config/instructions.md", shape: "The instructions" })), `${AT}.writes[1].path: the standing instructions are the operator's: no job writes them`);
  // Also where the company put them, and as the report itself.
  refused(t, (file) => void ((file.roles[0].writes as unknown[]).unshift({ path: "company/rules.md", shape: "The instructions" })), `${AT}.writes[0].path: the standing instructions are the operator's: no job writes them`, {
    paths: { instructions: "company/rules.md" },
  });
});

test("the file is read at every use: a change reaches the next call (§6.5.1)", (t) => {
  const r = rig(t);
  assert.equal(r.roles.get("researcher").rules[0], "Never give a number without its source.");
  const file = rolesFile();
  (file.roles[0] as Record<string, unknown>).rules = ["Say where every number comes from."];
  (file.roles[1] as Record<string, unknown>).manages = ["writer", "researcher"];
  file.roles.push({ ...file.roles[2], id: "clerk", name: "Clerk", purpose: "Files." });
  r.world.write(FILE, JSON.stringify(file));
  // Nothing was started again: the next call reads the file as it is now.
  const roles = createRoles(r.world.ctx);
  assert.deepEqual(roles.get("researcher").rules, ["Say where every number comes from."]);
  assert.deepEqual(roles.manages("editor"), ["writer", "researcher"]);
  assert.deepEqual(roles.managedBy("researcher"), ["editor"]);
  assert.equal(roles.get("clerk").name, "Clerk");
  assert.deepEqual(roles.list().map((one) => one.id), ["researcher", "editor", "writer", "clerk"]);
  assert.ok(section(r.task().prompt ?? "", "## Rules"), "a task queued after the change has the file as it is now");
});

test("roleViews: what the page lists of a role, in the order of the file", async (t) => {
  const empty = rig(t, { world: { roles: undefined } });
  assert.deepEqual(roleViews(empty.world.ctx, empty.queue, empty.timers), []);

  const r = rig(t);
  const of = (): ReturnType<typeof roleViews> => roleViews(r.world.ctx, r.queue, r.timers);
  // Before a server registered the timers of the roles, a role has none.
  assert.deepEqual(
    of().map((one) => [one.id, one.name, one.purpose, one.charter, one.defaultTask, one.manages, one.managedBy, one.schedule, one.queued, one.lastTask]),
    [
      ["researcher", "Researcher", "Reads the sources and writes the report.", "company/roles/researcher/charter.md", ["Read what your previous report left open and write today's report."], [], [], null, 0, null],
      ["editor", "Editor", "Judges a draft and hands the rewrite to a writer.", "company/roles/editor/charter.md", [], ["writer"], [], null, 0, null],
      ["writer", "Writer", "Rewrites a draft.", null, ["Rewrite the draft the editor named."], [], ["editor"], null, 0, null],
    ],
  );
  r.registerTimers();
  assert.deepEqual(of()[0].schedule, r.timers.get("role:researcher"));
  assert.deepEqual(of()[2].schedule, r.timers.get("role:writer"));

  // Queued, with a worker and parked are the tasks that wait.
  const first = await r.hold(r.task());
  const judgement = r.task("editor", { task: "Judge the draft." });
  const second = r.task();
  r.queue.park(judgement.id);
  const views = of();
  const brief = (one: ReturnType<typeof roleViews>[number]): unknown[] => [one.id, one.queued, one.lastTask?.id ?? null, one.lastTask?.status ?? null];
  assert.deepEqual(views.map(brief), [
    ["researcher", 2, second.id, "queued"],
    ["editor", 1, judgement.id, "parked"],
    ["writer", 0, null, null],
  ]);
  // The newest task is a job as a list shows it: whole but for its prompt and its task lines.
  const { prompt: _prompt, task: _task, ...view } = r.queue.get(second.id) as { prompt: string; task: string[] };
  assert.deepEqual(views[0].lastTask, view);
  assert.equal("prompt" in (views[0].lastTask as object), false);

  // A task that ended does not wait; the newest is still the last queued, done or not.
  await r.queue.complete(first.id, r.report(first));
  assert.deepEqual(
    of().map((one) => [one.queued, one.lastTask?.id ?? null, one.lastTask?.status ?? null]),
    [[1, second.id, "queued"], [1, judgement.id, "parked"], [0, null, null]],
  );
});
