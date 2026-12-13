// The kernel module `board` (§6.15): the board in four columns, with the forms that queue a task
// and open a to-do, and the drawer that shows one job whole. The board is the queue as the operator
// sees it (§6.19): nothing here changes the ledger by itself. Every act is a control whose
// attributes ask the page to POST (§6.15), and the page carries it out behind the token.

import { createQueue } from "../../jobs/index.ts";
import type { Job } from "../../jobs/index.ts";
import type { JobView } from "../../jobs/index.ts";
import type { CardContext, DrawerCard, DrawerContext, Html, MainCard } from "../../http/index.ts";
import { html, isPagePath, pathUrl } from "../html.ts";
import { jobItem, jobMeta } from "./lines.ts";
import type { Module } from "../types.ts";
import { at, form, joined, moment, NOTHING, opener, page, pill } from "./parts.ts";
import { jobTimeline } from "./timeline.ts";

/** How many jobs a column shows at the most (§6.15). */
const COLUMN = 50;

/** Where the reports are, relative to the root: the one folder the page serves under /media/ (§6.17). */
const REPORTS = "company/reports/";
/** The kinds the page shows as text. The other kinds it serves are left alone: a link is made only where it surely opens. */
const READABLE = /\.(md|txt|json)$/;

/** One column of the board. The jobs come in the order of the state, which is the order of §6.19. */
function column(title: string, jobs: readonly JobView[], now: string): Html {
  const shown = jobs.slice(0, COLUMN);
  return html`<div class="column">
    <h3>${title} <span class="muted">(${jobs.length})</span></h3>
    ${shown.length === 0 ? html`<p class="small muted">Nothing.</p>` : html`<ul class="jobs">${shown.map((job) => jobItem(job, now))}</ul>`}
    ${jobs.length > shown.length ? html`<p class="small muted">and ${jobs.length - shown.length} more</p>` : NOTHING}
  </div>`;
}

/** The four columns of §5: Queued holds what waits for a worker and what the operator parked, Running what a worker holds, For you the to-dos, Done what ended. */
function columns(jobs: readonly JobView[], now: string): Html {
  const of = (...statuses: string[]): JobView[] => jobs.filter((job) => statuses.includes(job.status));
  return html`<div class="board">
    ${column("Queued", of("queued", "parked"), now)}
    ${column("Running", of("leased"), now)}
    ${column("For you", of("open"), now)}
    ${column("Done", of("done", "failed", "cancelled"), now)}
  </div>`;
}

/** A form for a new task (§6.16, POST /api/tasks): a role and, when the role's default task is not what is wanted, a text of one's own. */
function newTask(roles: CardContext["state"]["roles"]): Html {
  if (roles.length === 0) return html`<p class="small muted">No role is in company/config/roles.json: a task is a role's. Add a role to the file to queue one.</p>`;
  return html`${form({ path: "/api/tasks" })}
    <h3>New task</h3>
    <div class="row">
      <label>Role <select name="role" required><option value="">Choose a role</option>${roles.map((role) => html`<option value="${role.id}">${role.name} (${role.id})</option>`)}</select></label>
      <label>Title (you may leave this empty) <input type="text" name="title" /></label>
    </div>
    <label>Task (you may leave this empty for the role's default task) <textarea name="task"></textarea></label>
    <div class="buttons"><button type="submit" class="primary">Queue the task</button></div>
  </form>`;
}

/** A form for a new to-do (§6.16, POST /api/todos). */
function newTodo(): Html {
  return html`${form({ path: "/api/todos" })}
    <h3>New to-do</h3>
    <div class="row">
      <label>Title <input type="text" name="title" required /></label>
      <label>Note (you may leave this empty) <input type="text" name="note" /></label>
    </div>
    <div class="buttons"><button type="submit" class="primary">Open the to-do</button></div>
  </form>`;
}

function body(context: CardContext): Html {
  const { jobs, now, roles } = context.state;
  return html`${columns(jobs, now)}
    ${newTask(roles)}
    ${newTodo()}`;
}

/** A link to a file the job wrote, where the page can show it; a file of another folder is only named. */
function readable(file: string): Html {
  if (!file.startsWith(REPORTS) || !READABLE.test(file)) return NOTHING;
  const path = `/media/${file.slice(REPORTS.length)}`;
  return isPagePath(path) ? html` <a href="${pathUrl(path)}">Read it on the page</a>` : NOTHING;
}

/** What was accepted of a job: the file, its size, and the to-dos its report opened. */
function result(job: Job): Html {
  const accepted = job.result;
  if (accepted === null) return html`<p class="small muted">Nothing was accepted yet.</p>`;
  return html`<p><span class="mono">${accepted.file}</span>, ${accepted.bytes} bytes, accepted ${moment(job.doneAt)}.${readable(accepted.file)}</p>
    ${accepted.todos.length === 0
      ? NOTHING
      : html`<p class="small">Its report opened ${accepted.todos.length} to-do(s) for the operator: ${joined(
          accepted.todos.map((id) => opener("job", id, id) ?? NOTHING),
          ", ",
        )}</p>`}`;
}

/** **Wake a worker** (§6.12): for a job that waits for one, when the company gives the command. The control is not there without it. */
function wake(job: Job, company: CardContext["state"]["company"]): Html {
  const path = at("api", "jobs", job.id, "wake");
  if (!company.wake || job.status !== "queued" || path === undefined) return NOTHING;
  return html`${form({ path, toast: "A worker was woken" })}<div class="buttons"><button type="submit">Wake a worker</button></div></form>`;
}

/** What the role of a job names as its transport (§6.12), said on the drawer of the job. A role that names none says nothing: the one in force serves it. */
function transportOf(job: Job, roles: CardContext["state"]["roles"]): Html {
  const named = roles.find((role) => role.id === job.role)?.transport ?? null;
  return named === null ? NOTHING : html`<p class="small">Its role names the transport <span class="mono">${named}</span>.</p>`;
}

/** One job whole (§6.15): what it asks, its prompt to copy, its files, its result, its error, and what happened to it. */
function drawerBody({ ctx, state, item }: DrawerContext): Html {
  const job = item as Job;
  const parent = job.parentId === null ? undefined : opener("job", job.parentId, job.parentId);
  const run = job.runId === null ? undefined : opener("run", job.runId, "the run");
  return html`<p>${pill(job.status)} <span class="mono small">${job.id}</span></p>
    <p class="small muted">${jobMeta(job, state.now)}${run === undefined ? NOTHING : html` · ${run}`}</p>
    ${parent === undefined ? NOTHING : html`<p class="small">${job.kind === "todo" ? "It came from" : "It was delegated in"} ${parent}.</p>`}
    ${transportOf(job, state.roles)}
    ${job.note === null ? NOTHING : html`<p class="small">Note: ${job.note}</p>`}
    ${job.cancelRequested ? html`<p class="small bad">Cancel asked: the job ends when ${job.leasedBy ?? "the worker"} reports, or when its lease runs out.</p>` : NOTHING}
    ${job.error === null ? NOTHING : html`<p class="small bad">${job.error}</p>`}
    ${wake(job, state.company)}
    <h3>${job.kind === "todo" ? "What is asked of you" : "The task"}</h3>
    <ol>${job.task.map((line) => html`<li>${line}</li>`)}</ol>
    <h3>The prompt</h3>
    ${
      // Reading and copying take no lease (§6.15): the prompt is already here, and a copy sends nothing.
      job.prompt === null
        ? html`<p class="small muted">A to-do has no prompt: the lines above are all that is asked.</p>`
        : html`<div class="buttons"><button type="button" class="primary" data-copy-text="${job.prompt}">Copy prompt</button></div>
            <pre>${job.prompt}</pre>`
    }
    <h3>The files it writes</h3>
    ${job.writes.length === 0 ? html`<p class="small muted">None: a to-do writes no file.</p>` : html`<ul>${job.writes.map((file) => html`<li class="mono">${file}</li>`)}</ul>`}
    <h3>The result</h3>
    ${result(job)}
    <h3>The timeline</h3>
    ${jobTimeline(ctx, job, state.now)}`;
}

const card: MainCard = { slot: "main", id: "board", title: "The board", order: 20, render: (context) => page(body(context)) };

/** The job whole, with its prompt: a list shows a job without it, and the drawer is asked for it. */
const jobDrawer: DrawerCard = {
  slot: "drawer",
  kind: "job",
  load: (ctx, id) => createQueue(ctx).get(id),
  title: (item) => {
    const job = item as Job;
    return `${job.id}: ${job.title}`;
  },
  render: (context) => page(drawerBody(context)),
};

export const board: Module = { id: "board", title: "The board", cards: [card, jobDrawer] };
