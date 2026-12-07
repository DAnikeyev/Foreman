// The company module of the example (docs/ARCHITECTURE.md, sections 6.15 and 6.22): all the logic
// this company adds to the kernel, in one file.
//
// - A validator for each of the two roles (section 6.8): code that looks at what a worker wrote
//   before the job is accepted. Its message names the file and what to fix, so that the worker can
//   fix it and report again.
// - A handler for the section `## Follow-ups` of a report (section 6.9): each line becomes a task of
//   the role that wrote the report, parked until the operator makes it ready.
// - A slice and a card that list what the jobs wrote (section 6.15): the newest first, and a failed
//   job with its error, so that what went wrong is on the page and not in a log.
//
// The module imports nothing of Foreman at run time: its types come from the package with
// `import type`, and every means it has is handed to it as `foreman` (D28).
import type { Html, MainCard, Module, ModuleApi, ReportSectionHandler, Row, StateSlice, Validator, WrittenText } from "@danikeyev/foreman";

/** The folder the page serves as media (section 6.17), relative to the root. A report there is one click from the card. */
const REPORTS = "company/reports";
/** The part every text in markdown of the researcher has: the text of its heading, without the marks. */
const PART = "Findings";
/** The same part as a message names it. */
const FINDINGS = `## ${PART}`;
/** The verdicts the reviewer may write. */
const VERDICTS = ["accept", "revise", "reject"];
/** The most reports the card lists: a page is read at a glance, and the drawer of a job says the rest. */
const LISTED = 50;

/** The jobs of a role that ended, the newest first: what they wrote, and what went wrong. */
const ENDED = `
  SELECT id, kind, role, title, status, runId, stage, result, error, attempts, doneAt
  FROM jobs
  WHERE kind IN ('task', 'tick') AND status IN ('done', 'failed')
  ORDER BY createdAt DESC, rowid DESC
  LIMIT ${LISTED}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The most characters of a parser's message that a refusal keeps. */
const SAID_CHARS = 120;

/**
 * What an error says, as a message keeps it: on one line, and in short. The parser of JSON quotes a
 * part of what it could not read, and a file may hold line breaks: a refusal is one line, and goes
 * into the error of a job and into the event log as one.
 */
function said(error: unknown): string {
  const line = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
  return line.length > SAID_CHARS ? `${line.slice(0, SAID_CHARS)}…` : line;
}

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. */
function shown(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** The lines of a text, whatever ends a line on the system that wrote it. */
const linesOf = (text: string): string[] => text.split(/\r\n|\n|\r/);

// ---- what the validators read of a text ----

/** The text of an ATX heading (`#` to `######`), in lower case; undefined for any other line. A closing run of marks is no part of it. */
function headingOf(line: string): string | undefined {
  const match = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
  if (match === null) return undefined;
  const raw = (match[1] ?? "").trim();
  return (/^#+$/.test(raw) ? "" : raw.replace(/[ \t]+#+$/, "").trim()).toLowerCase();
}

/** The line that opens, or closes, a block of fenced code: three or more backticks or tildes, up to three spaces in. */
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * The lines under the first heading whose text is `heading`, in any case and without its marks, up to
 * the next heading of any level; undefined when there is no such heading. A heading inside a block of
 * fenced code is none: the fence is followed as the report protocol follows it (section 6.9).
 */
function under(heading: string, lines: string[]): string[] | undefined {
  const wanted = heading.toLowerCase();
  let fence: { mark: string; length: number } | undefined;
  let start = -1;
  for (let at = 0; at < lines.length; at += 1) {
    const marks = FENCE.exec(lines[at] ?? "");
    // A fence ends with the same mark, at least as long, and nothing said after it.
    if (fence !== undefined) {
      if (marks !== null && marks[1][0] === fence.mark && marks[1].length >= fence.length && marks[2].trim() === "") fence = undefined;
      continue;
    }
    if (marks !== null) {
      fence = { mark: marks[1][0], length: marks[1].length };
      continue;
    }
    if (start === -1) {
      if (headingOf(lines[at] ?? "") === wanted) start = at;
      continue;
    }
    if (headingOf(lines[at] ?? "") !== undefined) return lines.slice(start + 1, at);
  }
  return start === -1 ? undefined : lines.slice(start + 1);
}

/** The report of a job: the first file it was to write (section 6.2.8). The queue promised that every file is there and is not empty. */
const reportOf = (files: WrittenText[]): WrittenText => files[0];

// ---- the validators (section 6.8): what is wrong, one line each, naming the file ----

/** The researcher: a text in markdown has a `## Findings` part, and it says something. */
const researchReport: Validator = ({ files }) => {
  const report = reportOf(files);
  const part = under(PART, linesOf(report.text));
  if (part === undefined) return [`${report.path}: the report has no "${FINDINGS}" part: add the heading, and one finding a line under it`];
  if (!part.some((line) => line.trim() !== "")) {
    return [`${report.path}: the "${FINDINGS}" part is empty: write one finding a line under the heading, each with the file it came from`];
  }
  return [];
};

/** The reviewer: a verdict as JSON, with one of three words and at least one reason. Every problem is named in the one refusal. */
const verdict: Validator = ({ files }) => {
  const report = reportOf(files);
  let parsed: unknown;
  try {
    parsed = JSON.parse(report.text);
  } catch (error) {
    return [`${report.path}: the verdict is not JSON (${said(error)}): write a JSON object with "verdict" and "reasons"`];
  }
  if (!isRecord(parsed)) return [`${report.path}: the verdict must be a JSON object with "verdict" and "reasons" (got ${shown(parsed)})`];
  const problems: string[] = [];
  if (!VERDICTS.includes(parsed.verdict as string)) {
    problems.push(`${report.path}: verdict must be one of ${VERDICTS.map((one) => `"${one}"`).join(", ")} (got ${shown(parsed.verdict)})`);
  }
  const reasons = parsed.reasons;
  if (!Array.isArray(reasons) || reasons.length === 0 || reasons.some((one) => typeof one !== "string" || one.trim() === "")) {
    problems.push(`${report.path}: reasons must be an array with at least one text, none empty: name the line of the text each reason is about`);
  }
  return problems;
};

// ---- the report handler (section 6.9): inside the transaction that accepts the report ----

/** The list marker a line of a report may begin with. */
const MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** Every line under `## Follow-ups` becomes a task of the role that wrote the report, parked: the operator reads it on the board and makes it ready when its turn comes (section 6.2.10). */
const followUps: ReportSectionHandler = {
  heading: "Follow-ups",
  handle: (section, tools) => {
    // Only a to-do has no role, and a to-do's file is never read as a report: there is nothing here for one.
    const role = section.job.role;
    if (role === null) return;
    for (const line of section.lines) {
      const text = line.replace(MARKER, "").trim();
      if (text === "") continue;
      // Queued now and parked at once. Both are the queue's own functions in this transaction: one that is refused refuses the report, and nothing of it remains.
      const task = tools.createTask({ role, task: text });
      tools.park(task.id);
    }
  },
};

// ---- the slice and the card (section 6.15): what the jobs wrote ----

/** One job of a role that ended, as the card lists it. */
interface Report {
  id: string;
  kind: "task" | "tick";
  status: "done" | "failed";
  role: string | null;
  title: string;
  /** The file that was accepted, relative to the root; null when nothing was. */
  file: string | null;
  bytes: number | null;
  /** Where the page serves the file (section 6.17), or null for a file the page does not serve. */
  media: string | null;
  runId: string | null;
  stage: string | null;
  attempts: number;
  error: string | null;
  doneAt: string | null;
}

function isReport(value: unknown): value is Report {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string";
}

/** Where the page serves a file of the reports folder (section 6.17), or null for any other file. Every part is made one word of an address. */
function mediaOf(file: string): string | null {
  if (!file.startsWith(`${REPORTS}/`)) return null;
  const parts = file.slice(REPORTS.length + 1).split("/").map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`));
  return `/media/${parts.join("/")}`;
}

function reportOfRow(row: Row): Report {
  let result: unknown = null;
  try {
    result = row.result === null ? null : JSON.parse(String(row.result));
  } catch {
    // Kept badly, or not at all: the job is listed without a file.
  }
  const file = isRecord(result) && typeof result.file === "string" ? result.file : null;
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    id: String(row.id),
    kind: row.kind === "tick" ? "tick" : "task",
    status: row.status === "failed" ? "failed" : "done",
    role: text(row.role),
    title: String(row.title),
    file,
    bytes: isRecord(result) && typeof result.bytes === "number" ? result.bytes : null,
    media: file === null ? null : mediaOf(file),
    runId: text(row.runId),
    stage: text(row.stage),
    attempts: Number(row.attempts ?? 0),
    error: text(row.error),
    doneAt: text(row.doneAt),
  };
}

/** One report of the list. A title and a path are a model's text: they are interpolations here, never markup. */
function item(foreman: ModuleApi, report: Report): Html {
  const { html, pathUrl } = foreman;
  // The drawer of the job says the rest: its prompt, its task and its files. An id the page cannot carry in an address draws no button.
  const drawer = String(pathUrl(`/api/drawer/job/${encodeURIComponent(report.id)}`));
  // Only a file of the reports folder is served by the page (section 6.17), and only under an address the page can carry. Anything else is shown as its path, without a link.
  const media = report.media === null ? "#" : String(pathUrl(report.media));
  const open = media === "#" ? "" : html` <a class="button small" href="${pathUrl(media)}">Open the file</a>`;
  return html`<li>
    <span class="nowrap">
      ${drawer === "#" ? report.id : html`<button type="button" class="small" data-drawer="${drawer}">${report.id}</button>`}
      <span class="pill ${report.status}">${report.status}</span>
      ${report.role === null ? "" : html`<span class="mono small">${report.role}</span>`}
    </span>
    <span class="small muted">${report.kind}${report.runId === null ? "" : html` of run ${report.runId}, stage ${report.stage}`}</span><br />
    <strong>${report.title}</strong><br />
    ${report.file === null ? "" : html`<span class="mono small">${report.file}</span>${open}`}
    ${report.error === null ? "" : html`<br /><span class="small bad">${report.error}</span>`}
  </li>`;
}

/** The slice `reports`: what the jobs of the roles wrote, the newest first. It reads the ledger through what the module was given, and writes nothing. */
function sliceOf(foreman: ModuleApi): StateSlice {
  return {
    id: "reports",
    read: ({ ctx }) => foreman.query(ctx.ledger, ENDED, []).map(reportOfRow),
  };
}

/** The card `reports`: the list of the slice, after the cards of the kernel. It takes no action: the drawer and the file are reads. */
function cardOf(foreman: ModuleApi): MainCard {
  const { html } = foreman;
  return {
    slot: "main",
    id: "reports",
    title: "Reports",
    order: 100,
    render: ({ slices }) => {
      const list = Array.isArray(slices.reports) ? slices.reports.filter(isReport) : [];
      if (list.length === 0) {
        return html`<p class="muted">No job of a role has ended yet. A task of a role, or a run of the pipeline, writes the first one.</p>`;
      }
      return html`<div class="scroll"><ul class="list">${list.map((report) => item(foreman, report))}</ul></div>`;
    },
  };
}

// ---- the module ----

/** The default export of a company module. */
export default function desk(foreman: ModuleApi): Module | Module[] {
  return {
    id: "desk",
    title: "Desk",
    validators: [
      { role: "researcher", validate: researchReport },
      { role: "reviewer", validate: verdict },
    ],
    reportHandlers: [followUps],
    slices: [sliceOf(foreman)],
    cards: [cardOf(foreman)],
  };
}
