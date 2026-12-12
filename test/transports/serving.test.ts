// What a headless transport leases when several run (§6.12): the jobs of the roles it serves, as the
// composition root says at every look, and no other's. The child is a fake here; a server that starts
// several transports, with real children, is in the tests of the app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { servingOf } from "../../src/transports/index.ts";
import { until } from "../core/helpers/world.ts";
import { jobStarted, rig, start, turns, writesAndEnds } from "./helpers/rig.ts";

/** Two roles: the writer names no transport, and goes by the one in force; the editor names "review-cli". */
const ROLES = [{ id: "writer", transport: undefined }, { id: "editor", transport: "review-cli" }];

test("servingOf: the one in force takes every role but those that name another transport; one that is not in force takes the roles that name it alone, and none when no role does", () => {
  assert.deepEqual(
    [servingOf(ROLES, "cli", "cli"), servingOf(ROLES, "review-cli", "cli"), servingOf([{ id: "writer", transport: undefined }], "cli", "cli"), servingOf(ROLES, "cli", "review-cli"), servingOf(ROLES, "other", "cli")],
    [{ exceptRoles: ["editor"] }, { roles: ["editor"] }, {}, { roles: [] }, { roles: [] }],
  );
});

test("a transport that is not in force leases only the jobs of the roles that name it: a tick of another role as little as a task", async (t) => {
  const r = rig(t);
  const others = [r.task(), r.tick()];
  const editors = r.task({ role: "editor", task: ["Judge the report."] });
  const it = start(r, { id: "review-cli", concurrency: 2 }, { serving: () => servingOf(ROLES, "review-cli", "cli") });
  writesAndEnds(r, it.spawn);
  await until(() => r.queue.get(editors.id)?.status === "done", "the editor's task to be done");
  await turns(10);
  assert.deepEqual(others.map((job) => r.queue.get(job.id)?.status), ["queued", "queued"], "the jobs of a role that names another transport wait for it");
  assert.deepEqual(it.spawn.starts.map((start) => jobStarted(start.args)), [editors.id]);
  assert.deepEqual(r.attempts().map((row) => [row.jobId, row.worker, row.outcome]), [[editors.id, "review-cli", "done"]]);
});

test("the one in force leases every job but those of the roles that name another transport, though that one does not run", async (t) => {
  const r = rig(t);
  const writers = [r.task(), r.tick()];
  const editors = r.task({ role: "editor", task: ["Judge the report."] });
  const it = start(r, { concurrency: 3 }, { serving: () => servingOf(ROLES, "cli", "cli") });
  writesAndEnds(r, it.spawn);
  await until(() => writers.every((job) => r.queue.get(job.id)?.status === "done"), "the jobs of the role that names none to be done");
  await turns(10);
  assert.deepEqual([r.queue.get(editors.id)?.status, it.spawn.starts.length], ["queued", 2], "a role's naming means the same whatever is in force");
  assert.deepEqual(it.spawn.starts.map((start) => jobStarted(start.args)).sort(), writers.map((job) => job.id).sort());
});

test("what it leases is asked at every look: a role that stops naming the transport is no longer served, and one that names it again is, with no change of the queue to wake the transport", async (t) => {
  const r = rig(t);
  let roles = [{ id: "editor", transport: "review-cli" }];
  let asks = 0;
  const it = start(r, { id: "review-cli" }, {
    serving: () => {
      asks += 1;
      return servingOf(roles, "review-cli", "cli");
    },
  });
  writesAndEnds(r, it.spawn);
  const first = r.task({ role: "editor", task: ["Judge the report."] });
  await until(() => r.queue.get(first.id)?.status === "done", "the editor's task, while the editor names the transport");

  // The role names another transport from now on: its jobs are no longer this transport's.
  roles = [{ id: "editor", transport: "other" }];
  const second = r.task({ role: "editor", task: ["Judge the report."] });
  await turns(40);
  const asked = asks;
  assert.deepEqual([r.queue.get(second.id)?.status, it.spawn.starts.length], ["queued", 1]);
  assert.ok(asked > 1, `asked at every look, and not once: ${asked}`);

  // And back: taken at a look that the timer brings, for nothing changed in the queue.
  roles = [{ id: "editor", transport: "review-cli" }];
  await until(() => r.queue.get(second.id)?.status === "done", "the editor's task to be taken once the role names the transport again");
  assert.ok(asks > asked, "and asked again since");
});
