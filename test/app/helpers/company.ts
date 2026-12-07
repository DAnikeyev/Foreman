// The config files of the company of every test of the area (§6.5): two roles, two pipelines, and for
// a test that needs them a headless transport and a company module. Nothing here names a real program:
// the command of the transport is the fake worker program of the tests, and the module is one of the
// files beside this one, copied into the company of a test.
//
// The company is made in a temporary folder by `makeWorld` and its `files` (§7.13): nothing of it is
// committed but these words.

import { fileURLToPath } from "node:url";
import { FAKE_WORKER } from "../../core/helpers/world.ts";

/** The name of the company of every test: what the opening line of a prompt shows. */
export const COMPANY = "Test desk";
/** The port of every company (§2.4): 0 takes any free port, so that no test asks a port of the machine. */
export const PORT = 0;
/** The ids of the two roles. */
export const ROLE_IDS = ["writer", "editor"];

/** The path of the company module of the tests under the root of a company. */
export const DESK_PATH = "company/modules/desk.ts";
/** The path of the module whose step waits, under the root of a company. */
export const WAIT_PATH = "company/modules/wait.ts";

/** The module files of the tests as they stand in this folder: a test copies one into the company it is to belong to. */
export const DESK_MODULE = fileURLToPath(new URL("./desk-module.ts", import.meta.url));
export const WAIT_MODULE = fileURLToPath(new URL("./wait-module.ts", import.meta.url));

/** One role as `roles.json` writes it: the ten fields of §6.5.4, its report named by the day and by the job. */
function role(id: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    purpose: `Does the work of the ${id}.`,
    charter: `company/roles/${id}/charter.md`,
    defaultTask: [`Do the default task of the ${id}.`],
    writes: [{ path: `company/reports/${id}/<day>-<job>.md`, shape: "A report" }],
    commands: [],
    rules: [],
    manages: [],
    scheduleDefault: { kind: "daily", time: "09:00" },
    ...change,
  };
}

/** Two roles: the editor was granted the writer (§6.10). */
export const ROLES = { roles: [role("writer"), role("editor", { manages: ["writer"] })] };

/** The charters of the two, each a file of its own under the root. */
export const CHARTERS: Record<string, string> = Object.fromEntries(ROLE_IDS.map((id) => [`company/roles/${id}/charter.md`, `# ${id}\n\nDo what is asked.\n`]));

/** A stage of kind `job`, as `pipeline.json` writes it: the writer writes a file of the run. */
function jobStage(name: string): Record<string, unknown> {
  return {
    name,
    title: `Write the ${name}`,
    kind: "job",
    role: "writer",
    task: [`Write the ${name}.`],
    reads: [],
    notReads: [],
    writes: [{ path: `company/runs/<run>/${name}.md`, shape: "The written file" }],
    commands: [],
    rules: [],
  };
}

/** `pipeline.json`: `brief`, of a job stage and a gate (§6.3.8); and `draft`, of one job stage. */
export const PIPELINES = {
  pipelines: [
    { id: "brief", title: "A brief", stages: [jobStage("draft"), { name: "approve", title: "Approve the brief", kind: "operator" }] },
    { id: "draft", title: "A draft", stages: [jobStage("draft")] },
  ],
};

/** `pipeline.json` of one pipeline whose only stage is the step of the waiting module (test 27). */
export const WAITING = {
  pipelines: [{ id: "wait", title: "Wait for a file", stages: [{ name: "wait", title: "Wait for the file", kind: "step", uses: "fixture:wait-for-file", limitMinutes: 5 }] }],
};

/** The id of the headless transport of a test that needs one. */
export const TRANSPORT = "fake-cli";

/** `transports.json` with one headless transport, whose command is the fake worker program (§6.12). */
export const TRANSPORTS = {
  transports: { [TRANSPORT]: { title: "Fake CLI", command: ["{node}", FAKE_WORKER, "--prompt-file", "{promptFile}"] } },
};
