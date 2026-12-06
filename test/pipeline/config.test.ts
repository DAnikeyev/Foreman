// pipeline.json read and checked (§6.5.5): what is wrong is refused by a message that names the file,
// the pipeline, the stage and what to give; what is left out has its default. And the rule of the
// external steps (§6.3.11), which is made only when the registered steps are given.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStepRegistry, loadPipelines } from "../../src/pipeline/index.ts";
import type { StageDefinition } from "../../src/pipeline/index.ts";
import { configError } from "../core/helpers/check.ts";
import { gate, jobStage, pipelineFile, rig, stepStage } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";

const AT = "company/config/pipeline.json";
const FIELDS = {
  job: "name, title, kind, role, authority, task, reads, notReads, writes, commands, rules",
  step: "name, title, kind, uses, limitMinutes",
  operator: "name, title, kind",
};
const internal: StageDefinition = { id: "mod:build", title: "Build", effect: "internal", run: () => {} };
const external: StageDefinition = { id: "site:publish", title: "Publish the site", effect: "external", run: () => {} };

/** Writes the whole of pipeline.json. */
function written(r: Rig, content: unknown): void {
  r.write("company/config/pipeline.json", JSON.stringify(content));
}

/** Two pipelines in one file, so that a message can name the second by its place. */
function twoPipelines(second: Record<string, unknown>[]): Record<string, unknown> {
  return { pipelines: [{ id: "brief", title: "A brief", stages: [jobStage("draft")] }, { id: "notes", title: "Notes", stages: second }] };
}

test("1. pipeline.json wrong: the messages name the pipeline and the stage, and say what to give", (t) => {
  const r = rig(t, { world: { pipelines: undefined } });
  const { ctx } = r.world;
  // No file is no pipeline.
  assert.deepEqual(loadPipelines(ctx), []);
  const wrong: [unknown, string][] = [
    [{}, `${AT}: pipelines is needed`],
    [{ pipelines: [] }, `${AT}: pipelines must hold at least one pipeline`],
    [{ pipelines: "brief" }, `${AT}: pipelines must be an array, one pipeline per entry (got "brief")`],
    [{ pipelines: [], other: 1 }, `${AT}: unknown field "other": the fields are pipelines`],
    [{ pipelines: ["brief"] }, `${AT}: pipelines[0]: must be an object with id, title and stages (got "brief")`],
    [{ pipelines: [{ id: "brief", title: "A brief", stages: [jobStage("draft")] }, { id: "brief", title: "Again", stages: [jobStage("draft")] }] }, `${AT}: pipelines[1].id: "brief" is in the file twice`],
    [{ pipelines: [{ id: "brief", title: "A brief", stages: [jobStage("draft")], notes: 1 }] }, `${AT}: pipelines[0]: unknown field "notes": the fields are id, title, stages`],
    [{ pipelines: [{ id: "Brief", title: "A brief", stages: [jobStage("draft")] }] }, `${AT}: pipelines[0].id: must be lower-case letters, digits or dashes, and begin with a letter (got "Brief")`],
    [{ pipelines: [{ id: "brief", title: "A brief", stages: [] }] }, `${AT}: pipelines[0].stages: the pipeline needs at least one stage`],
    [pipelineFile([jobStage("draft"), jobStage("draft")]), `${AT}: pipelines[0].stages[1].name: "draft" is in the pipeline "brief" twice`],
    [pipelineFile([jobStage("draft", { kind: "magic" })]), `${AT}: pipelines[0].stages[0].kind: must be "job", "step" or "operator" (got "magic")`],
    // A field of another kind is a field nobody knows there.
    [pipelineFile([jobStage("draft", { limitMinutes: 5 })]), `${AT}: pipelines[0].stages[0]: unknown field "limitMinutes": the fields of a job stage are ${FIELDS.job}`],
    [pipelineFile([stepStage("build", "mod:build", 5, { role: "writer" })]), `${AT}: pipelines[0].stages[0]: unknown field "role": the fields of a step stage are ${FIELDS.step}`],
    [pipelineFile([gate("ok", { uses: "mod:build" })]), `${AT}: pipelines[0].stages[0]: unknown field "uses": the fields of an operator stage are ${FIELDS.operator}`],
    [pipelineFile([stepStage("build", "mod:build", 0)]), `${AT}: pipelines[0].stages[0].limitMinutes: must be a whole number from 1 to 1440 (got 0)`],
    [pipelineFile([stepStage("build", "mod:build", 1441)]), `${AT}: pipelines[0].stages[0].limitMinutes: must be a whole number from 1 to 1440 (got 1441)`],
    [pipelineFile([stepStage("build", "mod:build", 2.5)]), `${AT}: pipelines[0].stages[0].limitMinutes: must be a whole number from 1 to 1440 (got 2.5)`],
    // Needed: the three of a job stage, and the two of a step.
    [pipelineFile([jobStage("draft", { role: undefined })]), `${AT}: pipelines[0].stages[0].role is needed`],
    [pipelineFile([jobStage("draft", { role: " " })]), `${AT}: pipelines[0].stages[0].role: must be a non-empty text (got " ")`],
    [pipelineFile([jobStage("draft", { task: [] })]), `${AT}: pipelines[0].stages[0].task is needed`],
    [pipelineFile([jobStage("draft", { task: ["Write.", "  "] })]), `${AT}: pipelines[0].stages[0].task[1]: must be a non-empty text (got "  ")`],
    [pipelineFile([jobStage("draft", { writes: [] })]), `${AT}: pipelines[0].stages[0].writes is needed`],
    [pipelineFile([jobStage("draft", { writes: [{ path: "company/runs/<run>/draft.md" }] })]), `${AT}: pipelines[0].stages[0].writes[0].shape is needed`],
    [pipelineFile([jobStage("draft", { writes: [{ path: "company/runs/<run>/draft.md", shape: "The file", more: 1 }] })]), `${AT}: pipelines[0].stages[0].writes[0]: unknown field "more": the fields are path, shape`],
    [pipelineFile([{ name: "build", title: "Run the build", kind: "step", uses: "mod:build" }]), `${AT}: pipelines[0].stages[0].limitMinutes is needed`],
    [pipelineFile([{ name: "build", title: "Run the build", kind: "step", limitMinutes: 5 }]), `${AT}: pipelines[0].stages[0].uses is needed`],
    [pipelineFile([gate("ok", { title: undefined })]), `${AT}: pipelines[0].stages[0].title is needed`],
    // The second stage of the second pipeline is named by both its places.
    [twoPipelines([jobStage("one"), stepStage("two", "mod:build", -1)]), `${AT}: pipelines[1].stages[1].limitMinutes: must be a whole number from 1 to 1440 (got -1)`],
  ];
  for (const [what, message] of wrong) {
    written(r, what);
    configError(() => loadPipelines(ctx), message);
  }
});

test("what is left out has its default, and what is given is kept", (t) => {
  const r = rig(t);
  written(r, pipelineFile([jobStage("draft", { reads: undefined, notReads: undefined, commands: undefined, rules: undefined })]));
  assert.deepEqual(loadPipelines(r.world.ctx), [
    {
      id: "brief",
      title: "A brief",
      stages: [
        {
          name: "draft",
          title: "Write the draft",
          kind: "job",
          role: "writer",
          authority: "propose",
          task: ["Write the draft."],
          reads: [],
          notReads: [],
          writes: [{ path: "company/runs/<run>/draft.md", shape: "The written file" }],
          commands: [],
          rules: [],
        },
      ],
    },
  ]);
  written(r, pipelineFile([jobStage("draft", { authority: "apply", rules: ["Cite."] })]));
  const stage = loadPipelines(r.world.ctx)[0].stages[0];
  assert.deepEqual(stage.kind === "job" ? [stage.authority, stage.rules] : [], ["apply", ["Cite."]]);
  written(r, pipelineFile([jobStage("draft", { authority: "try" })]));
  configError(() => loadPipelines(r.world.ctx), `${AT}: pipelines[0].stages[0].authority: must be "apply" or "propose" (got "try")`);
});

test("the caps of the lists of a stage, and the paths it may hold", (t) => {
  const r = rig(t);
  const { ctx } = r.world;
  const lines = (count: number, what: string): string[] => Array.from({ length: count }, (_, at) => `${what} ${at + 1}`);
  // Eighty lines, allowed each, and together over the cap of the text of a task.
  const long = lines(80, "x".repeat(200));
  const most: [Record<string, unknown>, string][] = [
    [jobStage("draft", { task: lines(81, "Do the thing number") }), `${AT}: pipelines[0].stages[0].task: 81 lines; the most is 80`],
    [jobStage("draft", { reads: lines(41, "company/sources/source") }), `${AT}: pipelines[0].stages[0].reads: 41 lines; the most is 40`],
    [jobStage("draft", { notReads: lines(21, "company/state: the ledger says nothing a draft needs") }), `${AT}: pipelines[0].stages[0].notReads: 21 lines; the most is 20`],
    [jobStage("draft", { writes: lines(21, "a-file").map((path) => ({ path, shape: "A file" })) }), `${AT}: pipelines[0].stages[0].writes: 21 lines; the most is 20`],
    [jobStage("draft", { commands: lines(31, "node --check a-file") }), `${AT}: pipelines[0].stages[0].commands: 31 lines; the most is 30`],
    [jobStage("draft", { rules: lines(31, "Be brief.") }), `${AT}: pipelines[0].stages[0].rules: 31 lines; the most is 30`],
    // The text of a task is held to the company's cap, as the prompt that is built from it is.
    [jobStage("draft", { task: long }), `${AT}: pipelines[0].stages[0].task: the task text is ${long.join("\n").length} characters in 80 lines; the most is 6000 characters in 80 lines: split it into tasks`],
    [jobStage("draft", { reads: ["../outside.md"] }), `${AT}: pipelines[0].stages[0].reads[0]: must be a path relative to the root, with forward slashes, no way up, no dot part and no drive (got "../outside.md")`],
    [jobStage("draft", { reads: ["company/sources/<week>/report.md"] }), `${AT}: pipelines[0].stages[0].reads[0]: "<week>" is not a placeholder: a path may hold <day>, <job>, <role> and <run> (got "company/sources/<week>/report.md")`],
  ];
  for (const [stage, message] of most) {
    written(r, pipelineFile([stage]));
    configError(() => loadPipelines(ctx), message);
  }
  // The most of each is allowed, placeholders included.
  written(
    r,
    pipelineFile([
      jobStage("draft", {
        reads: lines(40, "company/sources/<day>/source"),
        writes: lines(20, "company/runs/<run>/<role>-<job>-file").map((path) => ({ path, shape: "A file" })),
      }),
    ]),
  );
  const last = loadPipelines(ctx)[0].stages[0];
  assert.deepEqual(last.kind === "job" ? [last.reads.length, last.writes.length] : [], [40, 20]);
});

test("33. a stage's reads with 41 lines is refused when pipeline.json is read, with where and the numbers", (t) => {
  const r = rig(t);
  const reads = Array.from({ length: 41 }, (_, at) => `company/sources/source-${at + 1}.md`);
  written(r, pipelineFile([jobStage("draft"), jobStage("notes", { reads })]));
  configError(() => loadPipelines(r.world.ctx), `${AT}: pipelines[0].stages[1].reads: 41 lines; the most is 40`);
  // The most there is, is allowed.
  written(r, pipelineFile([jobStage("draft"), jobStage("notes", { reads: reads.slice(1) })]));
  const notes = loadPipelines(r.world.ctx)[0].stages[1];
  assert.equal(notes.kind === "job" ? notes.reads.length : 0, 40);
});

test("2. an external step before any operator stage is refused with the steps given, accepted without them, and accepted after a gate", (t) => {
  const r = rig(t);
  const { ctx } = r.world;
  const steps = createStepRegistry();
  const why = (where: string): string => `${AT}: ${where}: the step "site:publish" acts outside the company folder, so an operator stage must come before it`;
  written(r, pipelineFile([stepStage("build", "mod:build"), stepStage("publish", "site:publish")]));
  // Without the steps the rule is not made: a command line has no registry of steps.
  assert.equal(loadPipelines(ctx).length, 1);
  // A step nobody registered is not known to act outside: the rule is about what is registered.
  assert.equal(loadPipelines(ctx, steps).length, 1);
  steps.add(internal);
  assert.equal(loadPipelines(ctx, steps).length, 1);
  steps.add(external);
  configError(() => loadPipelines(ctx, steps), why("pipelines[0].stages[1]"));
  // A gate after the step is not a gate before it.
  written(r, pipelineFile([stepStage("publish", "site:publish"), gate("ok")]));
  configError(() => loadPipelines(ctx, steps), why("pipelines[0].stages[0]"));
  // After a gate it is accepted, and an internal step is accepted anywhere.
  written(r, pipelineFile([stepStage("build", "mod:build"), gate("ok"), stepStage("publish", "site:publish")]));
  assert.equal(loadPipelines(ctx, steps).length, 1);
  // Each pipeline is looked at on its own, and named by its place.
  written(r, {
    pipelines: [
      { id: "first", title: "First", stages: [gate("ok"), stepStage("publish", "site:publish")] },
      { id: "second", title: "Second", stages: [stepStage("publish", "site:publish")] },
    ],
  });
  configError(() => loadPipelines(ctx, steps), why("pipelines[1].stages[0]"));
});

test("38. a placeholder in a line of text is refused when the file is read, and the standing instructions are never written", (t) => {
  const r = rig(t);
  const { ctx } = r.world;
  const never = (where: string, word: string): string => `${AT}: ${where}: <${word}> is filled in a path, never in a line of text: name the file in writes or in reads`;
  const notWritten = (where: string): string => `${AT}: ${where}: the standing instructions are the operator's: no job writes them`;
  const wrong: [unknown, string][] = [
    [pipelineFile([jobStage("draft", { task: ["Write the draft of run <run>."] })]), never("pipelines[0].stages[0].task[0]", "run")],
    [{ pipelines: [{ id: "brief", title: "The <run> brief", stages: [jobStage("draft")] }] }, never("pipelines[0].title", "run")],
    [pipelineFile([jobStage("draft", { title: "The draft of <run>" })]), never("pipelines[0].stages[0].title", "run")],
    [pipelineFile([jobStage("draft", { notReads: ["company/state for <job>: the ledger says nothing a draft needs"] })]), never("pipelines[0].stages[0].notReads[0]", "job")],
    [pipelineFile([jobStage("draft", { rules: ["Done by <day>."] })]), never("pipelines[0].stages[0].rules[0]", "day")],
    [pipelineFile([jobStage("draft", { commands: ["node --check <role>.js"] })]), never("pipelines[0].stages[0].commands[0]", "role")],
    [pipelineFile([jobStage("draft", { writes: [{ path: "company/runs/<run>/draft.md", shape: "What <run> wrote" }] })]), never("pipelines[0].stages[0].writes[0].shape", "run")],
    // The standing instructions are the operator's alone (§6.5.7).
    [pipelineFile([jobStage("draft", { writes: [{ path: "company/config/instructions.md", shape: "The written file" }] })]), notWritten("pipelines[0].stages[0].writes[0].path")],
  ];
  // Their name in another case is the same file only where the file system has no case: `samePath` of foundation is so on win32 and darwin, and on Linux that is another file, which a job may write.
  if (process.platform === "win32" || process.platform === "darwin") {
    wrong.push([pipelineFile([jobStage("draft", { writes: [{ path: "company/config/INSTRUCTIONS.md", shape: "The written file" }] })]), notWritten("pipelines[0].stages[0].writes[0].path")]);
  }
  for (const [content, message] of wrong) {
    written(r, content);
    configError(() => loadPipelines(ctx), message);
  }
});
