// A company module of the tests, as a file of a company folder (§6.15): a validator, a settings
// section, a health check, a report handler and a slice, each of a kind a module may register. A test
// copies this file into the company it makes; the server of the test loads it from there.
//
// Its types come from the package by name, and nothing else does: a module has no import of Foreman
// at run time, and every means it has is handed to it as `foreman` (D28).

import type { Module, ModuleApi } from "@danikeyev/foreman";

/** What the validator of the writer asks of a report. */
const FINDINGS = "## Findings";

export default function desk(foreman: ModuleApi): Module {
  return {
    id: "desk",
    title: "Desk",
    validators: [
      {
        role: "writer",
        validate: ({ files }) => (files[0].text.includes(FINDINGS) ? [] : [`${files[0].path}: the report has no "${FINDINGS}" section: add one`]),
      },
    ],
    settings: [{ id: "desk", title: "Desk", fields: [{ key: "depth", label: "Depth", type: "integer", min: 1, max: 10, default: 3, about: "How deep the desk goes." }] }],
    healthChecks: [{ code: "desk.quiet", severity: "info", run: () => [] }],
    // Every line under the heading is a to-do for the operator, opened through the tools of the handler (§6.9).
    reportHandlers: [
      {
        heading: "Follow-ups",
        handle: (section, tools) => {
          for (const line of section.lines) {
            if (line.startsWith("- ")) tools.openTodo({ title: line.slice(2).trim(), note: "a follow-up of the report", origin: "report" });
          }
        },
      },
    ],
    slices: [{ id: "desk", read: ({ ctx }) => ({ jobs: Number(foreman.queryOne(ctx.ledger, "SELECT COUNT(*) AS n FROM jobs")?.n ?? 0) }) }],
  };
}
