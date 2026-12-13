// The kernel module `runs` (§6.15): the run that goes on, stage by stage with the last lines of
// their logs, the runs that ended, and the form that starts a run. Liveness is the point of this
// card (§1.3): a run that waits for a worker, for a step or for the operator says so here, with
// since when, instead of ending one day with a time limit spent on waiting.

import { ConfigError } from "../../core/index.ts";
import type { Ctx } from "../../core/index.ts";
import type { CardContext, DrawerCard, DrawerContext, Html, MainCard } from "../../http/index.ts";
import { getRun, loadPipelines, runView } from "../../pipeline/index.ts";
import type { RunView, StageView } from "../../pipeline/index.ts";
import { html } from "../html.ts";
import { runActions, runMeta } from "./lines.ts";
import type { Module } from "../types.ts";
import { form, lasted, moment, NOTHING, opener, page, pill } from "./parts.ts";
import { runTimeline } from "./timeline.ts";

/** How many lines of a stage's log the card shows. The drawer shows the whole tail the view keeps, which is the pipeline's own limit. */
const CARD_LINES = 5;
const WHOLE_TAIL = Number.POSITIVE_INFINITY;
/** The statuses of a run that goes on (§6.3.1). */
const GOING: readonly string[] = ["queued", "running", "waiting"];

/** The pipelines of the company, as the file names them. A wrong file is health's to say (§6.20): here it is named and the card goes on, so that the page stays open to show it. */
function readPipelines(ctx: Ctx): { pipelines: { id: string; title: string }[]; wrong: string | undefined } {
  try {
    return { pipelines: loadPipelines(ctx), wrong: undefined };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return { pipelines: [], wrong: error.message };
  }
}

/** One stage (§6.3.4): its status, its kind, its attempts, its time, and the last lines of its log. */
function stageBlock(stage: StageView, lines: number): Html {
  // A job stage has no limit of its own: it waited for a tick, and waiting is not work (§6.2.12, §6.3.6).
  const time = stage.kind === "job" ? `waited ${lasted(stage.waitedMs)}` : `${lasted(stage.activeMs)} of work`;
  const said = [
    stage.kind,
    stage.kind === "step" && stage.limitMinutes !== null ? `limit ${stage.limitMinutes} min` : "",
    stage.attempts === 0 ? "" : `attempt ${stage.attempts}`,
    stage.startedAt === null ? "" : time,
  ].filter((one) => one !== "");
  // The job of a stage is its tick, or the to-do of a gate (§6.3.2, §6.3.8).
  const job = stage.jobId === null ? undefined : opener("job", stage.jobId, stage.jobId);
  // A blank between the three parts, for a reading that has no layout: they are three spans side by side.
  return html`<div>
    <div class="stage ${stage.status}"><span>${stage.title} <span class="mono small">${stage.name}</span></span> ${pill(stage.status)} <span class="small muted">${said.join(" · ")}${
      job === undefined ? "" : " · "
    }${job}</span></div>
    ${stage.error === null ? NOTHING : html`<p class="small bad">${stage.error}</p>`}
    ${stage.logLines.length === 0 ? NOTHING : html`<pre>${stage.logLines.slice(-lines).join("\n")}</pre>`}
  </div>`;
}

/** What a run that waits for the operator says (§6.3.8): the stage it waits at, since when, and the to-do that is the operator's to answer. Nothing for a run that waits for no one. */
function atTheGate(run: RunView): Html {
  const gate = run.stages.find((stage) => stage.status === "waiting");
  const todo = run.waitingFor === null ? undefined : opener("job", run.waitingFor, "its to-do");
  if (gate === undefined) return todo === undefined ? NOTHING : html` · ${todo}`;
  return html` · it waits at the stage ${gate.title} since ${moment(gate.startedAt)}${todo === undefined ? "" : " · "}${todo}`;
}

/** The run that goes on: what it is, where it stands, what the operator can do, and its stages. */
function going(run: RunView, title: string, lines: number): Html {
  return html`<h3>${run.id} · ${title} ${pill(run.status)}</h3>
    <p class="small muted">${runMeta(run)}${atTheGate(run)}</p>
    ${run.error === null ? NOTHING : html`<p class="small bad">${run.error}</p>`}
    ${runActions(run)}
    <ol>${run.stages.map((stage) => html`<li>${stageBlock(stage, lines)}</li>`)}</ol>`;
}

/** The runs that ended, newest first, with what went wrong and the way to start a failed one again. */
function ended(runs: readonly RunView[], title: (id: string) => string): Html {
  if (runs.length === 0) return html`<p>No run has ended yet.</p>`;
  return html`<table>
    <thead><tr><th>Run</th><th>Status</th><th>Queued</th><th>Ended</th><th>What went wrong</th></tr></thead>
    <tbody>${runs.map(
      (run) =>
        html`<tr><td>${run.id} · ${title(run.pipeline)}${runActions(run)}</td><td>${pill(run.status)}</td><td>${moment(run.createdAt)}</td><td>${moment(run.endedAt)}</td><td>${run.error ?? ""}</td></tr>`,
    )}</tbody>
  </table>`;
}

/** The form that starts a run (§6.16, POST /api/runs): a pipeline, or the first of the file when none is chosen. */
function start(wrong: string | undefined, pipelines: readonly { id: string; title: string }[]): Html {
  return html`${wrong === undefined ? NOTHING : html`<p class="small bad">${wrong}</p>`}
    ${form({ path: "/api/runs" })}
    <div class="row">
      <label>Pipeline <select name="pipeline"><option value="">The first of company/config/pipeline.json</option>${pipelines.map((one) => html`<option value="${one.id}">${one.title} (${one.id})</option>`)}</select></label>
      <button type="submit" class="primary">Start a run</button>
    </div>
    </form>`;
}

/** The other runs that are queued or that wait, newest first. One is shown whole and none is hidden: each says where it stands, and one that waits for the operator is answered from here (§1.3). */
function alongside(runs: readonly RunView[], shown: RunView, title: (id: string) => string): Html {
  const others = runs.filter((run) => GOING.includes(run.status) && run.id !== shown.id);
  if (others.length === 0) return NOTHING;
  return html`<h3>Also going on, the newest first</h3>
    <ul class="list">${others.map(
      (run) => html`<li><p class="small">${opener("run", run.id, run.id)} ${pill(run.status)} · ${title(run.pipeline)}${atTheGate(run)}</p>${runActions(run)}</li>`,
    )}</ul>`;
}

function body(context: CardContext): Html {
  const { pipelines, wrong } = readPipelines(context.ctx);
  const title = (id: string): string => pipelines.find((one) => one.id === id)?.title ?? id;
  // One run runs at a time and it is the oldest (§6.3.5), so the newest is not the one to show whole: the run that runs comes first, then one that waits for the operator, then one that waits for the pipeline. The rest stand under it with their own acts.
  const live = context.state.runs.find((run) => run.status === "running") ?? context.state.runs.find((run) => run.status === "waiting") ?? context.state.runs.find((run) => run.status === "queued");
  return html`${start(wrong, pipelines)}
    ${live === undefined ? html`<p>No run is going on.</p>` : going(live, title(live.pipeline), CARD_LINES)}
    ${live === undefined ? NOTHING : alongside(context.state.runs, live, title)}
    <h3>The runs that ended</h3>
    ${ended(context.state.runs.filter((run) => !GOING.includes(run.status)), title)}`;
}

function drawerBody({ ctx, state, item }: DrawerContext): Html {
  const run = item as RunView;
  return html`${going(run, readPipelines(ctx).pipelines.find((one) => one.id === run.pipeline)?.title ?? run.pipeline, WHOLE_TAIL)}
    <h3>The timeline</h3>
    ${runTimeline(ctx, run, state.now)}`;
}

const card: MainCard = { slot: "main", id: "runs", title: "Runs", order: 30, render: (context) => page(body(context)) };

/** A run with its stages, whole: the state gives the newest fifty runs, and the drawer is asked for any. */
const runDrawer: DrawerCard = {
  slot: "drawer",
  kind: "run",
  load: (ctx, id) => {
    const run = getRun(ctx, id);
    return run === undefined ? undefined : runView(ctx, run);
  },
  title: (item) => `Run ${(item as RunView).id}`,
  render: (context) => page(drawerBody(context)),
};

export const runs: Module = { id: "runs", title: "Runs", cards: [card, runDrawer] };
