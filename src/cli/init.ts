// `init` (§6.18): a company that works, written into an empty folder. The five files are the least a
// company needs (§6.5): the company, one role with its charter, one pipeline of one job stage, and the
// standing instructions. Every one of them is the operator's to change after; none is written over.
//
// Nothing here is a command string, a token or a port: those have their defaults in foundation, and a
// file is written only where the operator has to say something.
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Refusal } from "../core/index.ts";
import type { Line } from "./output.ts";

/** The one role of the skeleton, and where its charter is (§6.5.1 recommends the place). */
const ROLE = "helper";
const CHARTER = `company/roles/${ROLE}/charter.md`;
/** The most a company's name may be long (§6.5.3). */
const NAME_CHARS = 80;

const CHARTER_TEXT = `# Helper

You do the task of the job you were given, and nothing else.

- Read the task and the files it names before you write.
- Write no file but those the job says to write.
- Say in the report what was done, what was not, and why.
- Begin a line with "Needs the operator:" for everything the operator alone can decide. Each one becomes a to-do.
`;

const INSTRUCTIONS = `# Standing instructions

What stands here the operator wrote. It stands over the task text where the two differ.

Replace this text with the rules of the company, or remove the file while it has none.
`;

/** The skeleton, in the order §6.18 names its files: the path relative to the root, and what it holds. */
function skeleton(name: string): [path: string, text: string][] {
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const report = { path: `company/reports/${ROLE}/<day>-<job>.md`, shape: "The report of the job: what was done, what was not, and what the operator is needed for" };
  return [
    ["company/config/company.json", json({ name })],
    [
      "company/config/roles.json",
      json({
        roles: [
          {
            id: ROLE,
            name: "Helper",
            purpose: "Does the task of one job and reports what was done.",
            charter: CHARTER,
            defaultTask: ["Read the reports you wrote before, do the next thing the company's files ask for, and write a report."],
            writes: [report],
            commands: [],
            rules: ["Say plainly what was done and what was not."],
            manages: [],
            scheduleDefault: { kind: "daily", time: "09:00" },
          },
        ],
      }),
    ],
    [CHARTER, CHARTER_TEXT],
    [
      "company/config/pipeline.json",
      json({
        pipelines: [
          {
            id: "first-look",
            title: "A first look at the company",
            stages: [
              {
                name: "report",
                title: "Write a first report",
                kind: "job",
                role: ROLE,
                // Nothing is applied by a first look: the operator reads the report and decides (§6.6.5).
                authority: "propose",
                task: ["Look through the company folder.", "Write a report of what the company has, what is still empty, and what should be done first."],
                reads: [],
                notReads: [],
                writes: [{ path: "company/runs/<run>/report.md", shape: "The first report of the company" }],
                commands: [],
                rules: [],
              },
            ],
          },
        ],
      }),
    ],
    ["company/config/instructions.md", INSTRUCTIONS],
  ];
}

/** The name of the company is its folder's (§6.5.3), cut to what a name may be. */
function nameOf(root: string): string {
  return (basename(root) || root).trim().slice(0, NAME_CHARS) || "Company";
}

/** Makes sure the root is a folder: one that is not there is made, and one that is a file is refused. Throws Refusal for a root that is no folder and cannot be made one. */
function ensureFolder(root: string): void {
  let stat: ReturnType<typeof statSync> | undefined;
  try {
    stat = statSync(root);
  } catch {
    // Not there, as far as this can tell: making it says what is wrong if anything is.
    stat = undefined;
  }
  if (stat !== undefined) {
    if (stat.isDirectory()) return;
    throw new Refusal(400, `"${root}" is not a folder: give the folder of the company with --root`);
  }
  try {
    mkdirSync(root, { recursive: true });
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new Refusal(400, `"${root}" cannot be made (${said}): give a folder this user may write to`);
  }
}

/** Writes one file of the skeleton. A file that is there is kept, whatever it holds. */
function write(root: string, [path, text]: [path: string, text: string], created: string[], kept: string[]): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  try {
    // The flag is what keeps a file: the write itself fails when one is there, and not a look taken before it.
    writeFileSync(file, text, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    kept.push(path);
    return;
  }
  created.push(path);
}

/** The files of a new company. */
export function init(root: string): Line {
  ensureFolder(root);
  const created: string[] = [];
  const kept: string[] = [];
  for (const file of skeleton(nameOf(root))) write(root, file, created, kept);
  return { ok: true, created, kept };
}
