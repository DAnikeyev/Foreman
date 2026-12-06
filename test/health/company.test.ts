// What health says of the company as it is set up (§6.20): a transport that is registered nowhere, a
// worker program that ended badly, a config file that is wrong, and a role whose work nobody checks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, ForemanError, iso, loadCompany } from "../../src/core/index.ts";
import type { ConfigReader, TransportReport } from "../../src/health/index.ts";
import { createRoles } from "../../src/roles/index.ts";
import { configError, failure } from "../core/helpers/check.ts";
import { codes, findingOf, noFinding, rig, role, rolesFile } from "./helpers/rig.ts";

test("11. a transport id that is registered nowhere: transport.unknown, with the registered ones in its message; transportId null: nothing", (t) => {
  const r = rig(t);
  const health = r.assess({ transportId: "fake-cli", registeredTransports: ["bridge", "desk"] });
  assert.deepEqual([health.status, codes(health)], ["problem", ["transport.unknown"]]);
  assert.deepEqual(findingOf(health, "transport.unknown"), {
    code: "transport.unknown",
    severity: "problem",
    message: 'The transport "fake-cli" is not registered; the registered ones are bridge, desk.',
    fix: `foreman settings set transport '{"id":"bridge"}'`,
  });
  assert.equal(findingOf(r.assess({ transportId: "old-one", registeredTransports: [] }), "transport.unknown").message, 'The transport "old-one" is not registered; the registered ones are none.');
  noFinding(r.assess(), "transport.unknown");
  noFinding(r.assess({ transportId: null, registeredTransports: [] }), "transport.unknown");
  // The command line is the company's own.
  const c = rig(t, { world: { company: { cli: "node fm.js" } } });
  assert.equal(findingOf(c.assess({ transportId: "x" }), "transport.unknown").fix, `node fm.js settings set transport '{"id":"bridge"}'`);
});

test("12. a transport whose last child exited with another code: transport.failed", (t) => {
  const r = rig(t);
  const at = iso(r.t0);
  const report: TransportReport = { id: "desk", lastExit: { jobId: "j-7", code: 1, at, tail: "Error: ENOENT: no such file or directory, open 'sources/index.json'\n    at run (worker.js:9)" }, lastError: null };
  const health = r.assess({ transportId: "desk", registeredTransports: ["bridge", "desk"], transport: report });
  assert.deepEqual([health.status, codes(health)], ["warning", ["transport.failed"]]);
  assert.deepEqual(findingOf(health, "transport.failed"), {
    code: "transport.failed",
    severity: "warning",
    message: `The worker program "desk" exited with code 1 at ${at}: Error: ENOENT: no such file or directory, open 'sources/index.json'\n    at run (worker.js:9).`,
    fix: "Run its command by hand from the root.",
  });
  // The state is in the document as it was given, and as a copy of it: a reader of health does not hold the transport's own state.
  assert.deepEqual(health.transport, report);
  assert.notEqual(health.transport, report);
  assert.notEqual(health.transport?.lastExit, report.lastExit);

  // Ended well, stopped by the transport itself, or never ran: nothing.
  for (const lastExit of [null, { jobId: "j-7", code: 0, at, tail: "" }, { jobId: "j-7", code: null, at, tail: "" }]) {
    const state: TransportReport = { ...report, lastExit };
    const given = r.assess({ transport: state });
    noFinding(given, "transport.failed");
    assert.deepEqual(given.transport, state);
  }
  assert.equal(r.assess().transport, null, "no server runs here");

  // A child that wrote nothing says so, and one that wrote a lot is cut, as a reason is.
  const said = (tail: string) => findingOf(r.assess({ transport: { ...report, lastExit: { jobId: "j-7", code: 2, at, tail } } }), "transport.failed").message;
  assert.equal(said("  \n"), `The worker program "desk" exited with code 2 at ${at}: it wrote nothing.`);
  assert.equal(said("x".repeat(900)), `The worker program "desk" exited with code 2 at ${at}: ${"x".repeat(500)}.`);
});

test("13. a company.json that is wrong, a pipeline.json that is wrong (through a ConfigReader): config.invalid, with the file's message", (t) => {
  const r = rig(t);
  const pipeline: ConfigReader = {
    file: "company/config/pipeline.json",
    read: () => {
      throw new ConfigError("company/config/pipeline.json: pipelines[0].stages[1].task is needed");
    },
  };
  const health = r.assess({ configs: [pipeline] });
  assert.deepEqual([health.status, codes(health)], ["problem", ["config.invalid"]]);
  assert.deepEqual(findingOf(health, "config.invalid"), {
    code: "config.invalid",
    severity: "problem",
    message: "company/config/pipeline.json: pipelines[0].stages[1].task is needed",
    fix: "Fix the file the message names.",
  });

  // The file was right when the company was opened, and was broken while the server runs: the reader is foundation's own, and the message is its own.
  r.world.write("company/config/company.json", JSON.stringify({ name: "Test desk", colour: "blue" }));
  const company: ConfigReader = { file: "company/config/company.json", read: (ctx) => void loadCompany(ctx.root) };
  const wrong = configError(() => loadCompany(r.world.ctx.root), /^company\/config\/company\.json: unknown field "colour"/);
  assert.equal(findingOf(r.assess({ configs: [company] }), "config.invalid").message, wrong.message);

  // Two wrong files: one finding, the first of the list.
  assert.equal(findingOf(r.assess({ configs: [company, pipeline] }), "config.invalid").message, wrong.message);
  assert.equal(findingOf(r.assess({ configs: [pipeline, company] }), "config.invalid").message, "company/config/pipeline.json: pipelines[0].stages[1].task is needed");

  // An error that is no ConfigError is no wrong file: it gets out as it is, and is not made a finding with a fix that would be wrong.
  const locked: ConfigReader = {
    file: "company/config/roles.json",
    read: () => {
      throw new ForemanError("ledger.locked", "the ledger file is held by another process");
    },
  };
  failure(() => r.assess({ configs: [locked] }), "ledger.locked", "the ledger file is held by another process");
});

test("a roles.json that holds no JSON is a wrong config file: said once, and no role is guessed from it", (t) => {
  const r = rig(t);
  r.world.write("company/config/roles.json", "{");
  const roles: ConfigReader = { file: "company/config/roles.json", read: (ctx) => void createRoles(ctx).list() };
  const read = r.assess({ configs: [roles] });
  assert.deepEqual(codes(read), ["config.invalid"]);
  assert.match(findingOf(read, "config.invalid").message, /^company\/config\/roles\.json: the file does not hold JSON/);
  // Without a reader of it, health reads the ids itself, and the same file is said the same way.
  assert.deepEqual(findingOf(r.assess(), "config.invalid"), findingOf(read, "config.invalid"));
  noFinding(r.assess(), "role.no-validator");
});

test("a roles.json that is wrong in what it says is refused by its reader, and no role of it is named", (t) => {
  const r = rig(t);
  r.world.write("company/config/roles.json", JSON.stringify({ roles: [role("researcher"), { ...role("editor"), purpose: undefined }] }));
  const roles: ConfigReader = { file: "company/config/roles.json", read: (ctx) => void createRoles(ctx).list() };
  const read = r.assess({ configs: [roles] });
  assert.equal(findingOf(read, "config.invalid").message, "company/config/roles.json: roles[1].purpose is needed");
  noFinding(read, "role.no-validator");
  // With no reader to refuse the file, health knows the ids alone: it names the first of them, for the file to be read by its reader is the caller's to give.
  assert.ok(findingOf(r.assess(), "role.no-validator").message.startsWith("Role researcher "));
});

test("14. a role without a validator: role.no-validator", (t) => {
  const r = rig(t, { world: { roles: rolesFile("researcher", "editor", "writer") } });
  const health = r.assess();
  assert.deepEqual([health.status, codes(health)], ["ok", ["role.no-validator"]]);
  assert.deepEqual(findingOf(health, "role.no-validator"), {
    code: "role.no-validator",
    severity: "info",
    message: 'Role researcher has no validator of its own: only "the file exists and is not empty" is checked.',
    fix: "Register one in a company module.",
  });
  // The first of the file that has none.
  assert.ok(findingOf(r.assess({ validated: ["researcher"] }), "role.no-validator").message.startsWith("Role editor "));
  assert.ok(findingOf(r.assess({ validated: ["editor"] }), "role.no-validator").message.startsWith("Role researcher "));
  noFinding(r.assess({ validated: ["researcher", "editor", "writer"] }), "role.no-validator");
  noFinding(rig(t).assess(), "role.no-validator");

  // The file is read at every look (§6.5.1): a role added while the server runs is seen at once.
  const s = rig(t);
  noFinding(s.assess(), "role.no-validator");
  s.world.write("company/config/roles.json", JSON.stringify(rolesFile("researcher")));
  assert.ok(findingOf(s.assess(), "role.no-validator").message.startsWith("Role researcher "));
});
