// The kernel module `settings` (§6.15): a form for every section in force, the kernel's and the
// modules' (§6.23). The sections are given to the card by the server, so the card knows none by
// name: what a module adds is on the page as soon as it is registered. Each setting has one home.
// What lives in the ledger is changed here; what lives in a file is shown with its file and is
// changed by hand, nowhere else, so that no setting can say two things (D14).

import type { CompanyConfig, FieldDef, SettingsSection } from "../../core/index.ts";
import type { CardContext, Html, MainCard } from "../../http/index.ts";
import { html } from "../html.ts";
import type { Module } from "../types.ts";
import { at, form, NOTHING, page } from "./parts.ts";

/** One field as the page sends it (§6.15): text, a number, a checkbox or a choice; a list as one text, its items separated by commas (D73). */
function input(field: FieldDef, value: unknown): Html {
  const limits = html`${field.min === undefined ? NOTHING : html` min="${field.min}"`}${field.max === undefined ? NOTHING : html` max="${field.max}"`}`;
  switch (field.type) {
    case "boolean":
      return html`<input type="checkbox" name="${field.key}"${value === true ? html` checked` : NOTHING} />`;
    case "integer":
      return html`<input type="number" name="${field.key}" value="${value ?? ""}" step="1"${limits} />`;
    case "number":
      return html`<input type="number" name="${field.key}" value="${value ?? ""}" step="any"${limits} />`;
    case "string":
      // A string that may be any text is written; one of a few is chosen.
      return field.options === undefined
        ? html`<input type="text" name="${field.key}" value="${String(value ?? "")}" />`
        : html`<select name="${field.key}">${field.options.map((one) => html`<option value="${one}"${one === value ? html` selected` : NOTHING}>${one}</option>`)}</select>`;
    default:
      return html`<input type="text" name="${field.key}" value="${Array.isArray(value) ? value.join(", ") : String(value ?? "")}" />`;
  }
}

/** A form for one section (§6.16, POST /api/settings/{section}): it sends the fields the operator changed; the others stay. */
function sectionForm(context: CardContext, section: SettingsSection): Html {
  const path = at("api", "settings", section.id);
  if (path === undefined) return html`<p class="small bad">The settings section "${section.id}" cannot be reached from the page.</p>`;
  const values = context.state.settings[section.id] ?? {};
  return html`${form({ path, toast: `${section.title} saved` })}
    <h3>${section.title} <span class="mono small">${section.id}</span></h3>
    ${section.fields.map(
      (field) =>
        html`<label>${field.label}${field.about === undefined ? NOTHING : html` <span class="small muted">${field.about}</span>`}${input(field, values[field.key])}${
          // The page is the server's own: what is true while a server runs is true wherever this is read (§6.23).
          field.whileRunning === undefined ? NOTHING : html` <span class="small caution">${field.whileRunning}</span>`
        }</label>`,
    )}
    <div class="buttons"><button type="submit" class="primary">Save</button></div>
  </form>`;
}

/** What lives in company.json (§6.5.3), shown with the file it lives in: changed by the operator, by hand, and by nothing else (§6.23). */
function fromTheFile(company: CompanyConfig): Html {
  const rows: [string, string][] = [
    ["Name", company.name],
    ["How the command line is started", company.cli],
    ["The header that carries the token", company.tokenHeader],
    ["Where ids begin", `runs ${company.ids.run}, jobs ${company.ids.job}`],
    ["The port of the page", String(company.server.port)],
    ["Paths", `state ${company.paths.state}; standing instructions ${company.paths.instructions}; worker procedure ${company.paths.automation}`],
    ["Limits", `a prompt ${company.limits.promptChars} characters; a task ${company.limits.taskChars}; a written file ${company.limits.reportBytes} bytes; a request body ${company.limits.bodyBytes} bytes`],
    ["Modules", company.modules.length === 0 ? "none" : company.modules.join(", ")],
    ["The pipeline of the routine", company.routine.pipeline ?? "the first of company/config/pipeline.json"],
    ...(["worker", "next", "done", "fail", "delegate"] as const).map((name): [string, string] => [`The ${name} command`, company.commands[name]]),
    // The one command of the file that Foreman starts itself (§6.12), written as a list: shown as the line it is, or as none.
    ["The wake command", company.commands.wake === undefined ? "none: no worker is woken from the page" : company.commands.wake.join(" ")],
  ];
  return html`<h3>Changed by hand</h3>
    <p class="small muted">These live in company/config/company.json and nowhere else: the page changes none of them. The file is read when a process starts.</p>
    <table>
      <tbody>${rows.map(([what, value]) => html`<tr><td>${what}</td><td class="mono">${value}</td></tr>`)}</tbody>
    </table>`;
}

function body(context: CardContext): Html {
  return html`${context.settingsSections.map((section) => sectionForm(context, section))}${fromTheFile(context.ctx.company)}`;
}

const card: MainCard = { slot: "main", id: "settings", title: "Settings", order: 90, render: (context) => page(body(context)) };

export const settings: Module = { id: "settings", title: "Settings", cards: [card] };
