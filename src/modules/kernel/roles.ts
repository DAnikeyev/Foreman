// The kernel module `roles` (§6.15): a role as its charter and its files make it, never as a
// session (§6.6.5). The card shows what each role is for, what it was granted and by whom (§6.10),
// which transport it names (§6.12), its schedule with the controls that set it, how many of its
// tasks wait, and Run now. The kernel knows no role: every line of it comes from
// company/config/roles.json and from the ledger.

import { createQueue } from "../../jobs/index.ts";
import type { Queue } from "../../jobs/index.ts";
import { createRoles, roleViews } from "../../roles/index.ts";
import type { Role, RoleView } from "../../roles/index.ts";
import { createTimers } from "../../timers/index.ts";
import type { DrawerCard, DrawerContext, Html, MainCard } from "../../http/index.ts";
import type { CardContext } from "../../http/index.ts";
import { html } from "../html.ts";
import { timerControls, timerFacts } from "./lines.ts";
import type { Module } from "../types.ts";
import { at, form, NOTHING, opener, page, pill } from "./parts.ts";

/** A list of role ids as a sentence: the roles a role manages, or none. */
const names = (ids: readonly string[]): string => (ids.length === 0 ? "no role" : ids.join(", "));

/** Run now (§6.16, POST /api/roles/{id}/run): the role's default task, or a text of the operator's own. */
function runNow(role: RoleView): Html {
  const path = at("api", "roles", role.id, "run");
  if (path === undefined) return NOTHING;
  return html`${form({ path })}
    <div class="row"><label>Run now: a title (you may leave this empty) <input type="text" name="title" /></label></div>
    <label>A task of your own (you may leave this empty for the role's default task) <textarea name="task"></textarea></label>
    <div class="buttons"><button type="submit" class="primary">Run now</button></div>
  </form>`;
}

/** What the card and the drawer both say of a role. */
function facts(role: RoleView): Html {
  const last = role.lastTask;
  return html`<p>${role.purpose}</p>
    <p class="small muted">Charter: ${role.charter === null ? "none, so the task is all that is asked of it" : html`<span class="mono">${role.charter}</span>`}</p>
    <p class="small">The operator granted it ${names(role.manages)}. It is granted to ${names(role.managedBy)}.</p>
    ${
      // What the role names for its jobs (§6.12); the one in force serves a role that names none.
      role.transport === null ? html`<p class="small">Its transport: none named; the one in force serves it.</p>` : html`<p class="small">Its transport: <span class="mono">${role.transport}</span>.</p>`
    }
    <p class="small">${role.queued} of its tasks wait for a worker. Its last task: ${
      last === null ? "none yet" : html`${opener("job", last.id, last.id)} ${pill(last.status)}`
    }</p>
    <h3>Schedule</h3>
    ${
      // Null until the server registers the timer of the role (§6.19).
      role.schedule === null
        ? html`<p class="small muted">No timer is registered for this role yet: the server registers it when it starts.</p>`
        : html`${timerFacts(role.schedule)}${timerControls(role.schedule.id, role.schedule, false)}`
    }`;
}

function body(context: CardContext): Html {
  const { roles } = context.state;
  if (roles.length === 0) return html`<p>No role is in company/config/roles.json.</p>`;
  // The way to the drawer of the role, which shows what only the file knows of it.
  return html`<div class="scroll"><ul class="list">${roles.map(
    (role) => html`<li><h3>${role.name} <span class="mono small">${role.id}</span> ${opener("role", role.id)}</h3>${facts(role)}${runNow(role)}</li>`,
  )}</ul></div>`;
}

interface Loaded {
  role: Role;
  view: RoleView;
}

/** One role whole: what the card shows, and what only the file knows: its default task, where it writes, what it runs and what must hold. */
function drawerBody({ item }: DrawerContext): Html {
  const { role, view } = item as Loaded;
  return html`<h3>${role.name} <span class="mono small">${role.id}</span></h3>
    ${facts(view)}
    ${runNow(view)}
    <h3>Its default task</h3>
    ${role.defaultTask.length === 0 ? html`<p class="small muted">None: every task of this role is given its text.</p>` : html`<ol>${role.defaultTask.map((line) => html`<li>${line}</li>`)}</ol>`}
    <h3>The files a task of it writes</h3>
    <ul>${role.writes.map((write) => html`<li><span class="mono">${write.path}</span>: ${write.shape}</li>`)}</ul>
    <h3>What it runs, in order</h3>
    ${role.commands.length === 0 ? html`<p class="small muted">Nothing.</p>` : html`<ol>${role.commands.map((command) => html`<li class="mono">${command}</li>`)}</ol>`}
    <h3>What must hold</h3>
    ${role.rules.length === 0 ? html`<p class="small muted">No rule is given.</p>` : html`<ul>${role.rules.map((rule) => html`<li>${rule}</li>`)}</ul>`}`;
}

const card: MainCard = { slot: "main", id: "roles", title: "Roles", order: 50, render: (context) => page(body(context)) };

/** The role whole, read from the file as it is now (§6.5.1): it is read at every use, never kept. */
const roleDrawer: DrawerCard = {
  slot: "drawer",
  kind: "role",
  load: (ctx, id) => {
    const role = createRoles(ctx).list().find((one) => one.id === id);
    if (role === undefined) return undefined;
    const queue: Queue = createQueue(ctx);
    const view = roleViews(ctx, queue, createTimers(ctx)).find((one) => one.id === id);
    return view === undefined ? undefined : { role, view };
  },
  title: (item) => {
    const { role } = item as Loaded;
    return `${role.name} (${role.id})`;
  },
  render: (context) => page(drawerBody(context)),
};

export const roles: Module = { id: "roles", title: "Roles", cards: [card, roleDrawer] };
