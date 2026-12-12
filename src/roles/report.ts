// The report protocol (§6.7, §6.9): what code does with a report once it has accepted it, inside the
// transaction that accepts it. First every line that asks for the operator becomes a to-do. Then, for
// each section a module registered a handler for, the handler runs with three tools that go through
// the queue. A handler that refuses undoes the whole acceptance, to-dos included: the job stays with
// the worker, and a report that comes again is read as a whole.
//
// A handler is module code, and it changes nothing by hand: what it changes, it changes through the
// tools, whose refusals are the queue's own.
import { ConfigError, ForemanError, Refusal } from "../core/index.ts";
import type { AcceptStep, Job, Queue } from "../jobs/index.ts";
import { shown } from "./config.ts";
import { createTask } from "./tasks.ts";
import type { ReportHandlerRegistry, ReportSection, ReportSectionHandler, ReportTools } from "./types.ts";

/** A title is cut to this many characters (§6.7). */
const TITLE_CHARS = 200;

/**
 * What one line of a report asks for the operator (§6.7). A report is written by a model: a list
 * marker, bold and any case are read, and the colon may stand inside the bold or after it.
 */
const ASKS = /^\s*(?:[-*+]|\d+[.)])?\s*(\*\*|__)?\s*needs the operator\s*(?:\*\*|__)?\s*:\s*(.*)$/i;
const MARKS = ["**", "__"] as const;

/**
 * The title: the text after the colon, without the bold marks that are the label's own or that enclose
 * it whole (§6.7). A mark inside stays: a text may hold it in earnest (`__init__.py`), and a title with
 * a bold word at each end is no title written whole in bold.
 */
function titleOf(after: string, label: string | undefined): string {
  let title = after.trim();
  for (;;) {
    const before = title;
    for (const mark of MARKS) {
      const inner = title.slice(mark.length, title.length - mark.length);
      if (title.startsWith(mark) && title.endsWith(mark) && !inner.includes(mark)) title = inner.trim();
    }
    // The label was opened with a mark: its closing one stands first after the colon, or last, with none like it in between.
    if (label !== undefined && title.startsWith(label)) title = title.slice(label.length).trim();
    else if (label !== undefined && title.endsWith(label) && !title.slice(0, -label.length).includes(label)) title = title.slice(0, -label.length).trim();
    if (title === before) return title;
  }
}

/** The title a line asks for, or undefined when it asks for nothing. */
function askedTitle(line: string): string | undefined {
  const match = ASKS.exec(line);
  if (match === null) return undefined;
  const title = titleOf(match[2], match[1]);
  // Nothing after the colon, or nothing but marks.
  if (title.replace(/\*\*|__/g, "").trim() === "") return undefined;
  // Not in the middle of a character that is written with two units.
  const last = title.charCodeAt(TITLE_CHARS - 1);
  return title.length > TITLE_CHARS ? title.slice(0, last >= 0xd800 && last <= 0xdbff ? TITLE_CHARS - 1 : TITLE_CHARS) : title;
}

// ---- sections and handlers ----

/** An ATX heading (`#` to `######`): its text, or undefined for any other line. */
function headingOf(line: string): string | undefined {
  const match = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
  if (match === null) return undefined;
  const raw = (match[1] ?? "").trim();
  // A closing sequence of marks is no part of the text: `## Follow-ups ##`.
  return /^#+$/.test(raw) ? "" : raw.replace(/[ \t]+#+$/, "").trim();
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The fence that is open: its mark and its length. */
type Fence = { mark: string; length: number };

/**
 * The fence open after a line. One opens with three back ticks or three tildes, and ends with the same
 * mark, at least as long, and nothing said after it. A report is read as markdown is: a line inside a
 * fence is code, whoever wrote it.
 */
function fenceAfter(fence: Fence | undefined, line: string): Fence | undefined {
  const marks = FENCE.exec(line);
  if (fence === undefined) return marks === null ? undefined : { mark: marks[1][0], length: marks[1].length };
  if (marks !== null && marks[1][0] === fence.mark && marks[1].length >= fence.length && marks[2].trim() === "") return undefined;
  return fence;
}

/**
 * The sections of a report whose heading is wanted, in the order they stand in it: from the heading to
 * the next heading of any level. A heading inside a fenced block of code is none (§6.9).
 */
function sectionsOf(job: Job, lines: string[], wanted: (heading: string) => boolean): ReportSection[] {
  const found: ReportSection[] = [];
  let open: { heading: string; lines: string[] } | undefined;
  let fence: Fence | undefined;
  const close = (): void => {
    if (open === undefined) return;
    // Without empty lines at both ends.
    while (open.lines.length > 0 && open.lines[0].trim() === "") open.lines.shift();
    while (open.lines.length > 0 && open.lines[open.lines.length - 1].trim() === "") open.lines.pop();
    found.push({ job, heading: open.heading, lines: open.lines, text: open.lines.join("\n") });
    open = undefined;
  };
  for (const line of lines) {
    const inside = fence !== undefined;
    fence = fenceAfter(fence, line);
    if (inside || fence !== undefined) {
      // The lines of a fenced block, and the fences themselves, are the section's and are no heading.
      open?.lines.push(line);
      continue;
    }
    const heading = headingOf(line);
    if (heading !== undefined) {
      close();
      if (wanted(heading)) open = { heading, lines: [] };
      continue;
    }
    open?.lines.push(line);
  }
  close();
  return found;
}

/** §6.9: the error as it is, its class and its status, with the section's heading put before its message. */
function withSection(heading: string, error: unknown): Error {
  const message = `section "${heading}": ${error instanceof Error ? error.message : String(error)}`;
  if (error instanceof Refusal) return new Refusal(error.status, message);
  if (error instanceof ConfigError) return new ConfigError(message);
  if (error instanceof ForemanError) return new ForemanError(error.code, message);
  if (error instanceof Error) {
    error.message = message;
    return error;
  }
  return new TypeError(message);
}

function call(handler: ReportSectionHandler, section: ReportSection, tools: ReportTools): void {
  try {
    const returned = handler.handle(section, tools) as unknown;
    // A handler that waits could write after the transaction has ended, or in the middle of another.
    if (typeof returned === "object" && returned !== null && typeof (returned as { then?: unknown }).then === "function") {
      // What it goes on to do after it returned is nobody's: its late refusal is not read, and it does not bring the process down.
      void Promise.resolve(returned).catch(() => undefined);
      throw new TypeError("the handler returned a promise: it is synchronous, and it returns before the transaction that accepts the report ends");
    }
  } catch (error) {
    throw withSection(section.heading, error);
  }
}

/** The handlers of each registry by its side, by heading in lower case. A registry offers no other way to its handlers (§7.5). */
const handlersOf = new WeakMap<ReportHandlerRegistry, Map<string, ReportSectionHandler>>();

export function createReportHandlers(): ReportHandlerRegistry {
  const handlers = new Map<string, ReportSectionHandler>();
  const order: string[] = [];
  const registry: ReportHandlerRegistry = {
    register(handler) {
      const heading = handler?.heading;
      if (typeof heading !== "string" || heading.trim() === "") {
        throw new ConfigError(`a report handler needs a heading: the text of an ATX heading, in any case (got ${shown(heading)})`);
      }
      if (typeof handler.handle !== "function") {
        throw new ConfigError(`the report handler for the heading "${heading}" has no function to call: give handle(section, tools)`);
      }
      const key = heading.trim().toLowerCase();
      if (handlers.has(key)) throw new ConfigError(`a report handler for the heading "${heading}" is registered twice: one heading, one handler`);
      handlers.set(key, handler);
      order.push(heading);
    },
    headings: () => [...order],
  };
  handlersOf.set(registry, handlers);
  return registry;
}

/** The accept step of the report protocol (§6.7): the to-dos of the lines, then the section handlers, whose tools go through the queue (§6.9). */
export function reportProtocol(handlers: ReportHandlerRegistry, queue: Queue): AcceptStep {
  const registered = handlersOf.get(handlers) ?? new Map<string, ReportSectionHandler>();
  return (input) => {
    const { ctx, job, result } = input;
    // The report is the first file the job was to write (§6.2.8).
    const report = input.files.find((file) => file.path === job.writes[0]) ?? input.files[0];
    if (report === undefined) return;
    // A task always, and a tick whose report is markdown: the protocol reads lines that ask for the operator.
    if (job.kind !== "task" && !/\.md$/i.test(report.path)) return;

    // 1. Every line that asks for the operator opens one to-do. The same title twice opens one.
    // A byte order mark at the start of a report is how the file was written, not a part of its first line.
    const lines = report.text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
    const seen = new Set<string>();
    let fence: Fence | undefined;
    for (const line of lines) {
      // A line inside a fenced block of code is a quotation: it asks for nothing, whoever it names (§6.7).
      const inside = fence !== undefined;
      fence = fenceAfter(fence, line);
      if (inside) continue;
      const title = askedTitle(line);
      if (title === undefined || title === "" || seen.has(title)) continue;
      seen.add(title);
      const todo = input.openTodo({
        title,
        // The whole line is what the operator is asked.
        task: [line],
        origin: "report",
        note: `asked for by the ${job.role ?? "unknown"} job ${job.id}: ${job.title}`,
        parentId: job.id,
      });
      result.todos.push(todo.id);
    }

    // 2. The handlers of the sections the report has, in the order the sections stand in it.
    const tools: ReportTools = {
      ctx,
      // A to-do opened by a report has the report as its origin and the reporting job as its parent (§6.2.2, §6.10), and its id goes with the others into the result.
      openTodo: (todo) => {
        const opened = input.openTodo({ ...todo, origin: "report", parentId: job.id });
        result.todos.push(opened.id);
        return opened;
      },
      // Never a delegation: the origin, the parent and the worker are not the handler's to give.
      createTask: (followUp) => createTask(ctx, queue, { role: followUp.role, task: followUp.task, title: followUp.title, origin: "report" }),
      park: (id) => queue.park(id),
    };
    for (const section of sectionsOf(job, lines, (heading) => registered.has(heading.toLowerCase()))) {
      const handler = registered.get(section.heading.toLowerCase());
      if (handler !== undefined) call(handler, section, tools);
    }
  };
}
