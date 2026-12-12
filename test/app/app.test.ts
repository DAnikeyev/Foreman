// The composition root (§7.13, tests 1 to 6 and 12): every part is there once the company is open; the
// modules of the company are loaded from their files and register into the registries; what they
// registered runs where it should; and an app that is refused, or closed, leaves nothing behind.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { changeSettings, iso, readSettings, recentEvents, Refusal } from "../../src/core/index.ts";
import { createTask } from "../../src/roles/index.ts";
import { literal, rejection } from "../core/helpers/check.ts";
import { makeTempDir, removeDir } from "../core/helpers/world.ts";
import { openApp } from "../../src/app/index.ts";
import { rig } from "./helpers/rig.ts";
import { COMPANY, DESK_PATH, ROLE_IDS, TRANSPORT, TRANSPORTS } from "./helpers/company.ts";

/** The ids of the kernel's modules, in the order of the page (§7.15). */
const KERNEL = ["health", "board", "runs", "queue", "roles", "timers", "usage", "events", "settings"];

/** A company whose modules are those named, on a rig of its own. */
function company(t: Parameters<typeof rig>[0], modules: string[], files: Record<string, string> = {}): ReturnType<typeof rig> {
  return rig(t, { world: { company: { modules }, files } });
}

test("1. openApp on a company without modules: every part is there; the timers routine and role:{id} are registered and disabled", async (t) => {
  const r = rig(t);
  const app = await r.open({ env: { ONE: "1" } });
  assert.equal(app.ctx.root, r.world.root);
  assert.equal(app.company.name, COMPANY);
  assert.equal(app.env.ONE, "1", "what children get is the env of the options");
  assert.deepEqual(app.transports.ids(), ["bridge"], "the bridge alone when there is no transports.json");
  assert.deepEqual(app.validators.roles(), []);
  assert.deepEqual(app.roles.list().map((one) => one.id), ROLE_IDS);
  assert.deepEqual(app.roles.manages("editor"), ["writer"]);
  assert.deepEqual(app.modules.list().map((one) => one.id), KERNEL, "the kernel's own modules, and no other");
  assert.deepEqual(app.settingsSections().map((one) => one.id), ["transport", "queue", "worker"], "the kernel's three, in the order of §6.23");
  assert.deepEqual(app.following(), []);
  assert.deepEqual(app.queue.list(), []);
  assert.deepEqual(app.queue.limits(), { attempts: 3, leaseMinutes: 30, backoffMinutes: [1, 5, 15, 60], batchMax: 4 });
  assert.deepEqual(app.timers.list().map((one) => [one.id, one.enabled, one.title]), [
    ["role:editor", false, "Editor: schedule"],
    ["role:writer", false, "Writer: schedule"],
    ["routine", false, "Routine"],
  ]);
  assert.ok(app.timers.list().every((one) => one.spec.kind === "daily" && one.spec.time === "09:00" && one.nextRunAt === null), "each with its definition's spec, and off");
  // Opening writes nothing to the log: what it may write is a timer that was not registered yet.
  assert.deepEqual(recentEvents(app.ctx.ledger, 20), []);

  // The env of the options replaces the process's own; left out, it is the process's.
  assert.equal((await r.open()).env, process.env);

  // A timer that was registered keeps the operator's switch and spec at the next opening (§6.4.7, §6.5.1).
  app.timers.set("role:writer", { enabled: true, spec: { kind: "interval", everyMinutes: 45 } });
  const again = await r.open();
  const kept = again.timers.get("role:writer");
  assert.deepEqual([kept?.enabled, kept?.spec, kept?.title], [true, { kind: "interval", everyMinutes: 45 }, "Writer: schedule"]);
  assert.deepEqual(again.timers.get("routine")?.enabled, false);
});

test("2. a company module in the company folder that registers a validator: the validator runs when a job of that role is reported", async (t) => {
  const r = company(t, [DESK_PATH]);
  r.desk();
  const app = await r.open();
  assert.deepEqual(app.modules.list().map((one) => one.id), [...KERNEL, "desk"]);
  assert.deepEqual(app.validators.roles(), ["writer"]);
  assert.deepEqual(app.settingsSections().map((one) => one.id), ["transport", "queue", "worker", "desk"], "the module's section stands after the kernel's three");
  assert.equal(readSettings(app.ctx.ledger, app.settingsSections()).desk.depth, 3);
  assert.deepEqual(app.modules.healthChecks.map((one) => one.code), ["desk.quiet"]);
  assert.deepEqual([...app.modules.slices].map((one) => one.id), ["usage", "desk"]);
  assert.deepEqual(recentEvents(app.ctx.ledger, 20), [], "a module's registration writes an event of none");

  // The report of a task of the writer, without what the validator asks for: refused, and the refusal names the file and what to add.
  const job = createTask(app.ctx, app.queue, { role: "writer", origin: "operator" });
  await app.queue.lease(job.id, "ann");
  r.write(job.writes[0], "# A report\n\nNothing to find here.\n");
  const refused = await rejection(
    () => app.queue.complete(job.id, job.writes[0]),
    "refused",
    new RegExp(`^${literal(job.id)} is not accepted: ${literal(job.writes[0])}: the report has no "## Findings" section: add one$`),
  );
  assert.ok(refused instanceof Refusal, "a refusal, with its status");
  assert.equal(refused.status, 409);
  assert.equal(app.queue.get(job.id)?.status, "leased", "the refusal leaves the job with the worker");

  // Fixed, it is accepted: the validator accepted it.
  r.write(job.writes[0], "# A report\n\n## Findings\n\nAll is well.\n");
  assert.equal((await app.queue.complete(job.id, job.writes[0])).status, "done");

  // A role the module gave no validator gets the built-in check alone (§6.8).
  const other = createTask(app.ctx, app.queue, { role: "editor", origin: "operator" });
  await app.queue.lease(other.id, "ann");
  r.write(other.writes[0], "Anything at all.\n");
  assert.equal((await app.queue.complete(other.id, other.writes[0])).status, "done");
});

test("3. a module file that throws when imported, one whose default export is not a function, one that is refused: openApp stops with company/modules/{path}: …", async (t) => {
  const cases: [path: string, text: string, message: RegExp][] = [
    ["company/modules/throws.ts", `throw new Error("the module threw when imported");\n`, /: the module threw when imported$/],
    ["company/modules/object.ts", `export default { id: "desk", title: "Desk" };\n`, /: its default export is not a function: a company module exports \(foreman\) => Module \| Module\[\]$/],
    ["company/modules/nothing.ts", `export const other = 1;\n`, /: its default export is not a function/],
    ["company/modules/gives.ts", `export default () => undefined;\n`, /: its default export gave undefined, and not a module or an array of them$/],
    ["company/modules/waits.ts", `export default async () => ({ id: "desk", title: "Desk" });\n`, /: its default export gave a promise: it returns a module/],
    ["company/modules/refused.ts", `export default () => ({ id: "bad id", title: "Bad" });\n`, /: a module id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "bad id"\)$/],
  ];
  for (const [path, text, message] of cases) {
    const r = company(t, [path], { [path]: text });
    // The path is the one company.json names, relative to the root: it is where a message about a file of the company begins (§6.5.2).
    const error = await rejection(() => r.open(), "config.invalid", new RegExp(`^${literal(path)}`));
    assert.match(error.message, message);
    assert.equal(error.cause instanceof Error, true, "what the module itself threw is kept under the refusal");
    // Nothing stays open: the folder goes, on Windows too.
    await r.close();
    await removeDir(r.world.root);
  }

  // In the order of the file: the module before the wrong one was registered, and it is the wrong one that is named.
  const r = company(t, [DESK_PATH, "company/modules/refused.ts"]);
  r.desk();
  r.write("company/modules/refused.ts", `export default () => ({ id: "kernel", title: "Standing in" });\n`);
  await rejection(() => r.open(), "config.invalid", /^company\/modules\/refused\.ts: the module "kernel" is not registered/);
  // A module given to openApp that stands in for the kernel's name is refused too, without a path: it is no file of the company.
  await rejection(() => r.open({ modules: [{ id: "kernel", title: "Standing in" }] }), "config.invalid", /^the module "kernel" is not registered/);
  // One given here is registered before the company's, so the company's is the one that comes twice.
  await rejection(() => r.open({ modules: [{ id: "desk", title: "A desk of the options" }] }), "config.invalid", /^company\/modules\/desk\.ts: the module "desk" is registered twice/);
});

test("4. a module path that leaves the root: refused, and nothing stays open", async (t) => {
  // With a way up in it, the company file itself refuses the path (§6.5.3), before any module is looked for.
  const root = makeTempDir("foreman-app-");
  t.after(() => removeDir(root));
  mkdirSync(join(root, "company", "config"), { recursive: true });
  writeFileSync(join(root, "company", "config", "company.json"), JSON.stringify({ modules: ["../outside/mod.ts"] }));
  await rejection(() => openApp(root), "config.invalid", /^company\/config\/company\.json: modules\[0\]: must be a path relative to the root/);
  // Nothing stays open of an app that was refused: the folder goes.
  await removeDir(root);

  // A link inside the company that leads out of it: refused by where the disk says it leads, before anything in it runs.
  const base = makeTempDir("foreman-app-");
  t.after(() => removeDir(base));
  const company = join(base, "company-root");
  const outside = join(base, "outside");
  mkdirSync(join(company, "company", "modules"), { recursive: true });
  mkdirSync(join(company, "company", "config"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(company, "company", "config", "company.json"), JSON.stringify({ modules: ["company/modules/outside/mod.ts"] }));
  writeFileSync(join(outside, "mod.ts"), `export default () => ({ id: "outside", title: "Outside" });\n`);
  if (link(t, outside, join(company, "company", "modules", "outside"))) {
    const refused = await rejection(() => openApp(company), "config.invalid", /^company\/modules\/outside\/mod\.ts: /);
    assert.match(refused.message, /is outside the company folder/);
    await removeDir(base);
  }
});

/** A link at `at` that leads to `target`. False where the system does not let a test make one, which it then says. */
function link(t: { diagnostic(message: string): void }, target: string, at: string): boolean {
  try {
    symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch (error) {
    t.diagnostic(`a link could not be made on this machine (${(error as NodeJS.ErrnoException).code}): the link is not tested here`);
    return false;
  }
}

test("5. transports.json with a headless transport: it is in the registry after bridge", async (t) => {
  const r = rig(t, { world: { transports: TRANSPORTS } });
  const app = await r.open();
  assert.deepEqual(app.transports.ids(), ["bridge", TRANSPORT]);
  assert.equal(app.transports.get(TRANSPORT)?.title, "Fake CLI");
  // The section that says which one is in force is checked against what is registered here (§6.23): the file's transport is accepted, a name nobody has is not.
  changeSettings(app.ctx, app.settingsSections(), "transport", { id: TRANSPORT });
  assert.equal(readSettings(app.ctx.ledger, app.settingsSections()).transport.id, TRANSPORT);
  assert.throws(
    () => changeSettings(app.ctx, app.settingsSections(), "transport", { id: "nope" }),
    (error: unknown) => error instanceof Error && /"nope" is not a transport that is registered/.test(error.message),
  );
});

test("6. the queue's accept step is the report protocol: a report line opens a to-do through the app's queue", async (t) => {
  const r = company(t, [DESK_PATH]);
  r.desk();
  const app = await r.open();
  const job = createTask(app.ctx, app.queue, { role: "editor", origin: "operator" });
  await app.queue.lease(job.id, "ann");
  r.write(
    job.writes[0],
    [
      "# Report",
      "",
      "- **Needs the operator:** Approve the budget",
      "- needs the operator: Approve the budget",
      "* Needs the operator: Sign off the draft",
      "",
      "## Follow-ups",
      "- Ask the library",
      "",
      "## Findings",
      "",
      "All is well.",
      "",
    ].join("\n"),
  );
  const done = await app.queue.complete(job.id, job.writes[0]);
  assert.deepEqual([done.status, done.result?.file, done.result?.todos.length], ["done", job.writes[0], 3], "two lines that ask for the operator, the same title counted once, and the handler's to-do");

  // The lines that ask (§6.7): one to-do for each title, through the queue, in the transaction that accepts the report.
  const [first, second, third] = done.result?.todos.map((id) => app.queue.get(id)) ?? [];
  assert.deepEqual(
    [first?.kind, first?.status, first?.role, first?.title, first?.task, first?.writes, first?.origin, first?.parentId, first?.note, first?.prompt, first?.attempts, first?.maxAttempts],
    ["todo", "open", null, "Approve the budget", ["- **Needs the operator:** Approve the budget"], [], "report", job.id, `asked for by the editor job ${job.id}: ${job.title}`, null, 0, 0],
  );
  assert.equal(first?.createdAt, iso(app.ctx.clock()));
  assert.equal(second?.title, "Sign off the draft");
  // The handler the module registered for a section ran after them, with the tools of the queue (§6.9).
  assert.deepEqual([third?.kind, third?.status, third?.title, third?.note, third?.origin, third?.parentId], ["todo", "open", "Ask the library", "a follow-up of the report", "report", job.id]);
  assert.deepEqual(recentEvents(app.ctx.ledger, 20).map((one) => one.kind).reverse(), ["job.created", "job.leased", "job.opened", "job.opened", "job.opened", "job.done"]);
});

test("12. close() twice does no harm; and what runs on the app is stopped before the ledger closes", async (t) => {
  const r = rig(t);
  const app = await r.open();
  await app.close();
  await app.close();
  assert.equal(app.ctx.ledger.isOpen, false);

  // `close()` stops what runs (§7.13): a server that went on with a closed ledger would answer errors for ever.
  const served = await r.serve();
  await served.app.close();
  assert.equal(await r.silent(served.handle.port), true, "the server does not answer any more");
  await served.handle.stop();
  assert.deepEqual(recentEvents(r.world.ctx.ledger, 20).map((one) => one.kind).reverse(), ["app.started", "app.stopped"]);
  assert.equal(served.app.ctx.ledger.isOpen, false);
  // The context of the world is another's, and stays open until the world closes.
  assert.equal(r.world.ctx.ledger.isOpen, true);
});

test("the queue of an app holds a report to the write-set check, as worker.checkWrites stands in the ledger: a file changed beside the job's own is refused by name, and is not once the setting is off (§6.2.8, §7.13)", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const task = createTask(app.ctx, app.queue, { role: "writer", origin: "operator" });
  app.queue.leaseNext({ worker: "ann" });
  r.write(task.writes[0] ?? "", "# Report\n\nDone.\n");
  r.write("company/reports/writer/notes.md", "A note the prompt did not ask for.\n");
  await rejection(
    () => app.queue.complete(task.id, task.writes[0] ?? ""),
    "refused",
    `${task.id} is not accepted: changed while the job was held, outside the files it names: company/reports/writer/notes.md. Put them back as they were, or take away what is new, then report again`,
  );
  assert.equal(app.queue.get(task.id)?.status, "leased", "the job keeps its attempt");
  // The page changes the setting through the same sections the app gives (§6.15).
  changeSettings(app.ctx, app.settingsSections(), "worker", { checkWrites: false });
  assert.equal((await app.queue.complete(task.id, task.writes[0] ?? "")).status, "done");
});
