// Which transport serves a role (§6.12): the one it names, else the one in force; the transports a
// server starts, which are those and no other; and the roles each of them serves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rolesServed, servingTransport, transportsInUse } from "../../src/roles/index.ts";

/** Four roles: one names none, one a headless transport, one the bridge, and one was read by a reader that gives null where none is named. */
const ROLES = [
  { id: "writer", transport: undefined },
  { id: "editor", transport: "review-cli" },
  { id: "reader", transport: "bridge" },
  { id: "clerk", transport: null },
];

test("the transport that serves a role is the one it names, else the one in force; with none in force known, only a role that names one is served", () => {
  assert.deepEqual(
    [
      servingTransport({ transport: "review-cli" }, "cli"),
      servingTransport({}, "cli"),
      servingTransport({ transport: null }, "cli"),
      servingTransport({ transport: "cli" }, null),
      servingTransport({ transport: null }, null),
    ],
    ["review-cli", "cli", "cli", "cli", null],
  );
});

test("the transports in use are the one in force and every one a role names, each once, the one in force first; and each serves the roles that name it, and for the one in force those that name none", () => {
  assert.deepEqual(transportsInUse(ROLES, "cli"), ["cli", "review-cli", "bridge"], "in the order of the roles after the one in force");
  assert.deepEqual(transportsInUse(ROLES, "review-cli"), ["review-cli", "bridge"], "a transport three roles go by is started once");
  assert.deepEqual(transportsInUse(ROLES.slice(0, 1), "cli"), ["cli"], "a company where no role names one");
  assert.deepEqual(
    [
      rolesServed(ROLES, "cli", "cli"),
      rolesServed(ROLES, "review-cli", "cli"),
      rolesServed(ROLES, "cli", "review-cli"),
      rolesServed(ROLES, "cli", null),
      rolesServed(ROLES, "bridge", "cli"),
    ],
    [["writer", "clerk"], ["editor"], [], [], ["reader"]],
  );
});
