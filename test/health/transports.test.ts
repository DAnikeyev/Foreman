// What health says of the transports a server runs (§6.12, §6.20): each with the roles it serves,
// the one in force first; a child that ended badly, of whichever transport's ended first; and a role
// that names a transport nobody started.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/core/index.ts";
import type { ConfigReader, TransportReport } from "../../src/health/index.ts";
import { createRoles } from "../../src/roles/index.ts";
import { codes, findingOf, MINUTE, noFinding, rig, role } from "./helpers/rig.ts";

/** A report of a transport: its last child ended with `code` at `at`, and wrote nothing. */
const report = (id: string, code: number | null, at: number): TransportReport => ({ id, lastExit: { jobId: `j-${id}`, code, at: iso(at), tail: "" }, lastError: null });

/** Two roles: the writer names no transport, the editor "review-cli". */
const ROLES = { roles: [role("writer"), { ...role("editor"), transport: "review-cli" }] };
const BOTH_VALIDATED = ["writer", "editor"];

test("the transports a server runs are in the document, the one in force first, each with the roles it serves; the file is read at every look, and a command gives none", (t) => {
  const r = rig(t, { world: { roles: ROLES } });
  const cli = report("cli", 0, r.t0);
  const review = report("review-cli", null, r.t0);
  const health = r.assess({ transportId: "cli", registeredTransports: ["bridge", "cli", "review-cli"], transport: cli, transports: [cli, review], validated: BOTH_VALIDATED });
  assert.deepEqual(codes(health), []);
  assert.deepEqual(health.transports, [
    { id: "cli", lastExit: cli.lastExit, lastError: null, inForce: true, roles: ["writer"] },
    { id: "review-cli", lastExit: review.lastExit, lastError: null, inForce: false, roles: ["editor"] },
  ]);
  // Copies, as `transport` is: a reader of health does not reach the state of a transport through it.
  assert.deepEqual([health.transports[0] === cli, health.transports[0]?.lastExit === cli.lastExit], [false, false]);

  // The file is read at every look (§6.5.1): a role that comes to name a transport is said to be served by it at once, and the one in force loses it.
  r.world.write("company/config/roles.json", JSON.stringify({ roles: [{ ...role("writer"), transport: "review-cli" }, { ...role("editor"), transport: "review-cli" }] }));
  assert.deepEqual(r.assess({ transports: [cli, review] }).transports.map((one) => one.roles), [[], ["writer", "editor"]]);

  // A command, where no server runs: no transport is said to run.
  assert.deepEqual(r.assess().transports, []);
});

test("transport.failed names the transport whose child ended first, of several: one finding a code; without the transports of a server, the one in force is looked at alone", (t) => {
  const r = rig(t);
  const now = r.t0;
  const first = report("review-cli", 2, now - 5 * MINUTE);
  const later = report("cli", 1, now - MINUTE);
  const well = report("other", 0, now);
  const health = r.assess({ transport: later, transports: [later, first, well] });
  assert.deepEqual(codes(health), ["transport.failed"]);
  assert.equal(findingOf(health, "transport.failed").message, `The worker program "review-cli" exited with code 2 at ${iso(now - 5 * MINUTE)}: it wrote nothing.`);
  assert.match(findingOf(r.assess({ transport: later }), "transport.failed").message, /^The worker program "cli" exited with code 1/);
  noFinding(r.assess({ transports: [well] }), "transport.failed");
});

test("a role that names a transport the server did not start is transport.unstarted, a problem with the restart as its fix: the first such role of the file is named", (t) => {
  const r = rig(t, { world: { roles: ROLES } });
  const cli = report("cli", null, r.t0);
  const given = { transportId: "cli", registeredTransports: ["bridge", "cli", "review-cli"], transport: cli, validated: BOTH_VALIDATED };
  // The server started the one in force, and the role names another: nobody leases the jobs of that role.
  const health = r.assess({ ...given, transports: [cli] });
  assert.deepEqual([health.status, codes(health)], ["problem", ["transport.unstarted"]]);
  assert.deepEqual(findingOf(health, "transport.unstarted"), {
    code: "transport.unstarted",
    severity: "problem",
    message: 'Role editor names the transport "review-cli", which the server did not start: the transports a role names are read when the server starts.',
    fix: "Restart the server: foreman stop, then foreman start",
  });
  // Both are started: nothing is said, and the bridge a role names is started with the rest.
  noFinding(r.assess({ ...given, transports: [cli, report("review-cli", null, r.t0)] }), "transport.unstarted");
  // The first of the file is named where several roles name what nobody started.
  const s = rig(t, { world: { roles: { roles: [{ ...role("writer"), transport: "one-cli" }, { ...role("editor"), transport: "review-cli" }] } } });
  assert.match(findingOf(s.assess({ transports: [cli] }), "transport.unstarted").message, /^Role writer names the transport "one-cli"/);
});

test("transport.unstarted is made by a server alone: a command gives no transports and says nothing of what nobody started; a roles.json that is wrong is the finding of the file, and no role of it is guessed from", (t) => {
  const r = rig(t, { world: { roles: ROLES } });
  const cli = report("cli", null, r.t0);
  const command = { transportId: "cli", registeredTransports: ["bridge", "cli", "review-cli"], validated: BOTH_VALIDATED };
  noFinding(r.assess(command), "transport.unstarted");

  // The file holds no JSON: said once, as a wrong file is, and no transport is looked for in it.
  r.world.write("company/config/roles.json", "{");
  const read = r.assess({ transports: [cli] });
  assert.deepEqual(codes(read), ["config.invalid"]);
  // And through its reader, which refuses it: the same one finding.
  const roles: ConfigReader = { file: "company/config/roles.json", read: (ctx) => void createRoles(ctx).list() };
  assert.deepEqual(codes(r.assess({ transports: [cli], configs: [roles] })), ["config.invalid"]);
});
