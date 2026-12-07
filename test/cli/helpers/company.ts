// The config files of the company of every test of the command line, as the areas read them (§6.5):
// three roles, two pipelines and, for a test that needs it, one headless transport. Nothing here names
// a real program: the command of the transport is the fake worker of the tests.

/** The headless transport of a test that needs one, as the example company has it (§6.22). */
export const TRANSPORT = "fake-cli";
/** The ids of the three roles. */
export const ROLE_IDS = ["writer", "editor", "reviewer"];

/** One role as `roles.json` writes it: its report is named by the day and by the job, and it manages what it was granted. */
function role(id: string, manages: string[] = []): Record<string, unknown> {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    purpose: `Does the work of the ${id}.`,
    charter: `company/roles/${id}/charter.md`,
    defaultTask: [`Do the default task of the ${id}.`],
    writes: [{ path: `company/reports/${id}/<day>-<job>.md`, shape: "A report" }],
    commands: [],
    rules: [],
    manages,
    scheduleDefault: { kind: "daily", time: "09:00" },
  };
}

/** Three roles: the editor was granted the writer (§6.10), and nobody the reviewer. */
export const ROLES = { roles: [role("writer"), role("editor", ["writer"]), role("reviewer")] };

/** The charters of the three, each a file of its own under the root. */
export const CHARTERS: Record<string, string> = Object.fromEntries(ROLE_IDS.map((id) => [`company/roles/${id}/charter.md`, `# ${id}\n\nDo what is asked.\n`]));

/** A stage of kind `job`, as `pipeline.json` writes it: the writer writes a file of the run. */
function jobStage(name: string): Record<string, unknown> {
  return {
    name,
    title: `Write the ${name}`,
    kind: "job",
    role: "writer",
    authority: "propose",
    task: [`Write the ${name}.`],
    reads: [],
    notReads: [],
    writes: [{ path: `company/runs/<run>/${name}.md`, shape: "The written file" }],
    commands: [],
    rules: [],
  };
}

/** `pipeline.json`: `brief`, of one job stage; and `release`, of a job stage and a gate (§6.3.8). */
export const PIPELINES = {
  pipelines: [
    { id: "brief", title: "A brief", stages: [jobStage("draft")] },
    { id: "release", title: "A release", stages: [jobStage("draft"), { name: "approve", title: "Approve the release", kind: "operator" }] },
  ],
};

/** `transports.json` with one headless transport, whose command is the fake worker program (§6.22). */
export const TRANSPORTS = {
  transports: { [TRANSPORT]: { title: "Fake CLI", command: ["{node}", "workers/fake-worker.ts", "--prompt-file", "{promptFile}"] } },
};
