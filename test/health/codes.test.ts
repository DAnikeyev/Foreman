// The table of the codes (§6.20) as data: what the findings are ordered by, what the docs compare their
// table with, and which codes are the doctor's alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HEALTH_CODES } from "../../src/health/index.ts";

test("20. HEALTH_CODES has the eighteen codes of §6.20, in its order", () => {
  assert.deepEqual(HEALTH_CODES, [
    { code: "config.invalid", severity: "problem", doctorOnly: false },
    { code: "ledger.locked", severity: "problem", doctorOnly: true },
    { code: "transport.unknown", severity: "problem", doctorOnly: false },
    { code: "transport.unstarted", severity: "problem", doctorOnly: false },
    { code: "worker.absent", severity: "problem", doctorOnly: false },
    { code: "job.stuck", severity: "problem", doctorOnly: false },
    { code: "run.ownerless", severity: "problem", doctorOnly: false },
    { code: "server.foreign", severity: "problem", doctorOnly: true },
    { code: "worker.overdue", severity: "warning", doctorOnly: false },
    { code: "job.lease-lost", severity: "warning", doctorOnly: false },
    { code: "job.failed", severity: "warning", doctorOnly: false },
    { code: "run.failed", severity: "warning", doctorOnly: false },
    { code: "timer.error", severity: "warning", doctorOnly: false },
    { code: "transport.failed", severity: "warning", doctorOnly: false },
    { code: "server.absent", severity: "warning", doctorOnly: true },
    { code: "run.waiting", severity: "info", doctorOnly: false },
    { code: "todo.open", severity: "info", doctorOnly: false },
    { code: "role.no-validator", severity: "info", doctorOnly: false },
  ]);
  // No code twice, and the table itself goes from the problems through the warnings to the informations: a finding put by its code keeps that order.
  assert.equal(new Set(HEALTH_CODES.map((one) => one.code)).size, 18);
  const rank = { problem: 0, warning: 1, info: 2 };
  const ranks = HEALTH_CODES.map((one) => rank[one.severity]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
  // Three are the doctor's alone: the ledger that cannot be opened, and the two answers of a port nobody here owns.
  assert.deepEqual(
    HEALTH_CODES.filter((one) => one.doctorOnly).map((one) => one.code),
    ["ledger.locked", "server.foreign", "server.absent"],
  );
});
