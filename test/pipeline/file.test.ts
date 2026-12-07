// What a run asks of the files while it runs (§6.3.11): a stage starts only with its role in
// roles.json and its definition in pipeline.json, and an external step only behind an operator stage.
// The clock is the test's: a look is 20 ms of the machine, and every other moment is moved by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { continueRun } from "../../src/pipeline/index.ts";
import { until } from "../core/helpers/world.ts";
import { gate, jobStage, pipelineFile, rig, stepStage } from "./helpers/rig.ts";

test("a job stage whose role is gone between the claim and its start fails when it starts, with what the roles say", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), stepStage("build", "mod:build")]) } });
  r.steps.add({ id: "mod:build", title: "Build", effect: "internal", run: () => {} });
  const run = r.start();
  // The role goes while the engine checks the pipeline of the run, before the transaction of the claim.
  let gone = false;
  const racing = new Proxy(r.steps, {
    get(target, property) {
      if (property === "get") {
        return (id: string) => {
          if (!gone) {
            gone = true;
            r.write("company/config/roles.json", JSON.stringify({ roles: [] }));
          }
          return target.get(id);
        };
      }
      return Reflect.get(target, property);
    },
  });
  await r.engine({ steps: racing }).start();
  assert.deepEqual([r.run(run.id)?.status, gone], ["running", true]);
  await until(() => r.run(run.id)?.status === "failed", "the run to fail");
  assert.deepEqual([r.stage("draft").status, r.stage("draft").attempts, r.stage("draft").error], ["failed", 1, 'no role "writer": the roles are none']);
  assert.equal(r.ticks(run.id).length, 0);
  assert.deepEqual(r.kinds(), ["run.queued", "run.started", "run.stage.started", "run.stage.failed", "run.failed"]);
});

test("a stage the pipeline lost after the run was queued fails when the run reaches it, and says what to do", async (t) => {
  const r = rig(t, { world: { pipelines: pipelineFile([jobStage("draft"), jobStage("review")]) } });
  const run = r.start();
  r.write("company/config/pipeline.json", JSON.stringify(pipelineFile([jobStage("draft")])));
  const engine = r.engine();
  await engine.start();
  await until(() => r.ticks(run.id, "draft").length === 1, "the tick of the first stage");
  await r.work(r.ticks(run.id, "draft")[0]);
  await until(() => r.run(run.id)?.status === "failed", "the run to fail at the stage that is gone");
  assert.equal(
    r.run(run.id)?.error,
    'pipeline "brief" has no stage "review" of kind job any more in company/config/pipeline.json: the file was changed after the run was queued. Put the stage back, or cancel the run',
  );
  assert.deepEqual([r.stage("draft").status, r.stage("review").status, r.stage("review").attempts], ["done", "failed", 1]);

});

test("an external step runs after its gate, and a run without a gate is stopped at its claim", async (t) => {
  const r = rig(t, {
    world: {
      pipelines: {
        pipelines: [
          { id: "site", title: "The site", stages: [gate("ok"), stepStage("publish", "site:publish", 5)] },
          { id: "early", title: "Too early", stages: [stepStage("publish", "site:publish", 5)] },
        ],
      },
    },
  });
  let ran = 0;
  r.steps.add({ id: "site:publish", title: "Publish the site", effect: "external", run: () => { ran += 1; } });
  const early = r.start("early");
  const gated = r.start("site");
  const engine = r.engine();
  await engine.start();
  await until(() => r.run(early.id)?.status === "failed", "the run without a gate to fail");
  assert.match(r.run(early.id)?.error ?? "", /an operator stage must come before it$/);
  assert.equal(ran, 0);
  await until(() => r.run(gated.id)?.status === "waiting", "the gated run to wait");
  assert.equal(ran, 0);
  continueRun(r.world.ctx, r.queue, gated.id);
  await until(() => r.run(gated.id)?.status === "done", "the gated run to be done");
  // The step ran once, after the gate, and never before.
  assert.equal(ran, 1);
  assert.deepEqual(r.stages(gated.id).map((stage) => [stage.name, stage.status]), [["ok", "done"], ["publish", "done"]]);
});
