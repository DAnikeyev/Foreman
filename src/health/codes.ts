// The codes of §6.20 as data. The table is the one truth of a code's severity and of the order of the
// findings, and it says which codes the doctor alone makes: `assessHealth` never makes those. A check
// of a module may take none of these codes (the registry of the modules refuses it), and the test of the
// docs compares this table with the document.
import type { Finding, Severity } from "./types.ts";

/** Every code of §6.20, in its order. */
export const HEALTH_CODES: { code: string; severity: Severity; doctorOnly: boolean }[] = [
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
];

const RANK: Record<Severity, number> = { problem: 0, warning: 1, info: 2 };

/** Where a code stands in the table. A code that is in no row stands after every one that is. */
export function codeRank(code: string): number {
  const at = HEALTH_CODES.findIndex((one) => one.code === code);
  return at === -1 ? HEALTH_CODES.length : at;
}

/** The severity the table gives a code; undefined for a code that is not one of the kernel's. */
export function severityOf(code: string): Severity | undefined {
  return HEALTH_CODES.find((one) => one.code === code)?.severity;
}

/**
 * A finding of the kernel. Its severity is the one the table gives its code, so the two cannot
 * disagree. A code that is in no row is a typo made in code: it is refused here, where it is made, and
 * not shown on a page as a finding nobody can act on.
 */
export function finding(code: string, message: string, fix: string): Finding {
  const severity = severityOf(code);
  if (severity === undefined) throw new TypeError(`"${code}" is not a code of §6.20`);
  return { code, severity, message, fix };
}

/** §6.20: the problems, then the warnings, then the informations; in each, the order of the codes. */
export function byCodes(a: Finding, b: Finding): number {
  return RANK[a.severity] - RANK[b.severity] || codeRank(a.code) - codeRank(b.code);
}
