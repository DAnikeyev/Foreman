// What the architecture document says of the shape of the kernel (§7.13, tests 34 and 39): the areas and
// their steps (the tables of §3 and of §4), and every path the Files tables of §7 name. The document is the
// contract, and the tests hold the repository to it as it is written, not to a copy of its tables kept
// beside them.

import { readFile } from "./source.ts";

export interface Area {
  name: string;
  step: number;
  /** The folders of the area, as the table of §3 names them. */
  paths: string[];
  /** Its folder under `src`, when it has one: `core` for foundation. */
  src: string | null;
}

interface Named {
  /** The area whose Files table names it. */
  area: string;
  path: string;
  /** The line of the document it is named on. */
  line: number;
}

/** The lines of one section of the document, from its heading to the next of the same level: `## 3.` is `"3"`. */
function section(lines: string[], number: string): string[] {
  const start = lines.findIndex((line) => line.startsWith(`## ${number}. `));
  if (start === -1) throw new Error(`the document has no section ${number}`);
  const end = lines.findIndex((line, at) => at > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end);
}

/** The cells of a row of a table. A pipe a cell holds is written `\|`. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

/** Whether a row is one of a table's, and not its head or the line under the head. */
const isRow = (line: string): boolean => line.startsWith("|") && !/^\|\s*-{3,}/.test(line);

/** What a cell names between backticks. */
const quoted = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((one) => one[1]);

function document(): string[] {
  return readFile("docs/ARCHITECTURE.md").split(/\r\n|\n/);
}

/** The areas with their steps, as the two tables say: §3 for the folders, §4 for the steps, and the two must agree. */
export function areas(): Area[] {
  const lines = document();
  const areasOf: Area[] = [];
  for (const row of section(lines, "3").filter(isRow).slice(1)) {
    const [name, step, paths] = cells(row);
    const folder = quoted(paths).find((path) => path.startsWith("src/")) ?? null;
    areasOf.push({ name, step: Number(step), paths: quoted(paths), src: folder === null ? null : folder.slice("src/".length) });
  }
  const steps = new Map<string, number>();
  for (const row of section(lines, "4").filter(isRow).slice(1)) {
    const [step, names] = cells(row);
    for (const name of names.split(",").map((one) => one.trim())) steps.set(name, Number(step));
  }
  if (areasOf.length < 10 || steps.size !== areasOf.length) throw new Error(`the tables of §3 and §4 were not read as tables: ${areasOf.length} areas, ${steps.size} steps`);
  for (const area of areasOf) {
    if (steps.get(area.name) !== area.step) throw new Error(`§3 says ${area.name} is of step ${area.step}, and §4 says ${steps.get(area.name)}`);
  }
  return areasOf;
}

/** Every path the Files tables of section 7 name, with the area that names it and the line it is named on. */
export function namedPaths(): Named[] {
  const named: Named[] = [];
  let area: string | null = null;
  let inFiles = false;
  document().forEach((line, index) => {
    // Another chapter of the first level ends section 7, if one follows it.
    if (/^## /.test(line)) {
      inFiles = false;
      area = null;
      return;
    }
    // `### 7.4 timers` has no subtitle, and the others have one after a colon.
    const ofArea = /^### 7\.\d+ ([a-z][a-z-]*)(?::|\s*$)/.exec(line);
    if (ofArea !== null) {
      area = ofArea[1];
      inFiles = false;
      return;
    }
    if (/^#### /.test(line)) {
      inFiles = /^#### Files/.test(line);
      return;
    }
    if (area === null || !inFiles || !isRow(line)) return;
    // The head of the table names a column "File", and is no path.
    const [first] = cells(line);
    for (const path of quoted(first)) {
      if (path.includes("/") || /^README\.md$/.test(path)) named.push({ area, path, line: index + 1 });
    }
  });
  if (named.length < 80 || new Set(named.map((one) => one.area)).size < 12) throw new Error(`the Files tables of section 7 were not read as tables: ${named.length} paths`);
  return named;
}
