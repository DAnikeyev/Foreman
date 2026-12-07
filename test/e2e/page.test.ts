// The page of a copy of the example (docs/ARCHITECTURE.md, section 7.14, test 7): the page itself
// with the token its script reads, the state document with the cards of the kernel's modules and of
// the example, a report served as media, and the drawer of a job. On the clock of the test, in the
// process of the test, on a port the system gives.
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/index.ts";
import type { Job, StateDocument } from "../../src/index.ts";
import { KERNEL_CARDS, cardOf } from "./helpers/page.ts";
import { body, rig } from "./helpers/rig.ts";
import { offer, take, taskOf } from "./helpers/work.ts";

const MINUTE = 60_000;
/** The name of the worker. */
const ANN = "ann";
/** Why a worker gives up a job. */
const REASON = "the verdict could not be written";

/** One job of a role that ended, as the slice of the example reads it. */
interface Report {
  id: string;
  kind: string;
  status: string;
  role: string | null;
  title: string;
  file: string | null;
  bytes: number | null;
  media: string | null;
  runId: string | null;
  stage: string | null;
  attempts: number;
  error: string | null;
  doneAt: string | null;
}

/** The reports of a state document: the slice of the example, which is a key of its own beside the keys of the kernel. */
const reportsOf = (state: StateDocument): Report[] => (state as unknown as { reports: Report[] }).reports;

test("7. the page: GET / is 200; GET /api/state has the cards of the nine kernel modules and of the example; GET /media/researcher/{report} gives the report's text", async (t) => {
  const r = rig(t);
  const app = await r.open();
  const served = await r.serve({ app });

  // The page, with the token and the name of its header in its two meta tags: what the script of the page reads (section 6.17). And the files of the page, by their plain names.
  const page = await served.get("/");
  assert.deepEqual([page.status, page.headers["content-type"]], [200, "text/html; charset=utf-8"]);
  assert.ok(page.text.includes(`<meta name="foreman-token" content="${served.handle.token}" />`), "the page carries the token of this server");
  assert.ok(page.text.includes(`<meta name="foreman-token-header" content="${app.ctx.company.tokenHeader}" />`), "and the name of the header it goes in");
  assert.deepEqual(
    (await Promise.all(["shell.js", "dom.js", "style.css"].map((name) => served.get(`/${name}`)))).map((one) => [one.status, one.headers["content-type"]]),
    [
      [200, "text/javascript; charset=utf-8"],
      [200, "text/javascript; charset=utf-8"],
      [200, "text/css; charset=utf-8"],
    ],
  );
  // A POST without the token is refused, and changes nothing.
  const noToken = await served.post("/api/tasks", { role: "researcher" }, null);
  assert.deepEqual([noToken.status, body<{ error: string }>(noToken).error, app.queue.list({ kind: "task" }).length], [
    403,
    `a POST needs the token in the ${app.ctx.company.tokenHeader} header`,
    0,
  ]);

  // The state document with no job yet: the nine cards of the kernel and the card of the example, in that order. The card says that nothing was written.
  let state = body<StateDocument>(await served.get("/api/state"));
  assert.deepEqual(state.cards.map((card) => card.id), [...KERNEL_CARDS, "reports"]);
  assert.equal(cardOf(state, "reports").includes("No job of a role has ended yet."), true, "the card of the example says that nothing was written yet");
  assert.deepEqual(reportsOf(state), [], "and its slice is a key of the state document, empty");

  // A task of the researcher is queued through the page. Its title is markup a model could write: it must come out as text.
  const title = `<script>alert('x')</script> & <b>bold</b>`;
  const queued = await served.post("/api/tasks", { role: "researcher", title });
  assert.equal(queued.status, 200);
  const job = take(app, body<{ job: Job }>(queued).job, ANN);
  const file = job.writes[0] as string;
  const text = '# A report\n\n## Findings\n\n- One finding, with a <tag> and an "ampersand" in it.\n';
  r.write(file, text);
  assert.equal((await offer(app, job, file)).status, "done");

  // The report is served as media, from the folder of the reports alone: its text as it was written, with nothing added.
  const media = file.slice("company/reports/".length);
  const report = await served.get(`/media/${media}`);
  assert.deepEqual([report.status, report.headers["content-type"], report.text], [200, "text/plain; charset=utf-8", text]);

  // Nothing else is served under /media/: a kind that is not served, a file of another folder of the company, and a way out of the folder, however it is written.
  r.write("company/reports/researcher/notes.html", "<p>kept to itself</p>");
  const refused = async (path: string): Promise<{ status: number; ok: boolean; error: string }> => {
    const answer = await served.get(path);
    assert.equal(/Research desk|kept to itself|"name"/.test(answer.text), false, `${path} gives nothing of the company: ${answer.text.slice(0, 160)}`);
    return { status: answer.status, ...body<{ ok: boolean; error: string }>(answer) };
  };
  assert.deepEqual(await refused("/media/notes.html"), { status: 404, ok: false, error: "not a media file" });
  assert.deepEqual(await refused("/media/config/company.json"), { status: 404, ok: false, error: "no such file: config/company.json" });
  for (const path of ["/media/..%2Fconfig%2Fcompany.json", "/media/..%2fconfig%2fcompany.json", "/media/%2e%2e%2fconfig%2fcompany.json"]) {
    assert.deepEqual(await refused(path), { status: 403, ok: false, error: `"../config/company.json" is outside the reports folder` }, path);
  }

  // The state document holds what was written, in the slice of the example. Its card shows the report with a link to the file and the drawer of its job. The title is text on the page, whoever wrote it.
  state = body<StateDocument>(await served.get("/api/state"));
  assert.deepEqual(reportsOf(state), [
    { id: job.id, kind: "task", status: "done", role: "researcher", title, file, bytes: Buffer.byteLength(text), media: `/media/${media}`, runId: null, stage: null, attempts: 1, error: null, doneAt: iso(r.clock.now()) },
  ]);
  const card = cardOf(state, "reports");
  const escaped = `&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;`;
  assert.ok(card.includes(`<strong>${escaped}</strong>`), "the title is escaped");
  assert.equal(card.includes("<script>alert"), false, "and nothing of it is markup");
  assert.ok(card.includes(`<span class="mono small">${file}</span> <a class="button small" href="/media/${media}">Open the file</a>`), "the file is one click away, under the address the page serves it");
  assert.ok(card.includes(`<button type="button" class="small" data-drawer="/api/drawer/job/${job.id}">${job.id}</button>`), "and so is the job");
  assert.ok(card.includes('<span class="pill done">done</span>'));

  // A job that failed is on the card too, the newest first, with what went wrong: the error is on the page and not in a log alone.
  const bad = take(app, taskOf(app, "reviewer"), ANN);
  app.queue.fail(bad.id, REASON);
  for (const backoff of [1, 5]) {
    r.clock.advance(backoff * MINUTE);
    app.queue.lease(bad.id, ANN);
    app.queue.fail(bad.id, REASON);
  }
  assert.equal(app.queue.get(bad.id)?.status, "failed");
  state = body<StateDocument>(await served.get("/api/state"));
  assert.deepEqual(reportsOf(state).map((one) => [one.id, one.status, one.file, one.attempts, one.error]), [
    [bad.id, "failed", null, 3, `after 3 attempts: ${REASON}`],
    [job.id, "done", file, 1, null],
  ]);
  const failedCard = cardOf(state, "reports");
  assert.ok(failedCard.indexOf(`<strong>${bad.title}</strong>`) < failedCard.indexOf(`<strong>${escaped}</strong>`), "the newest first");
  assert.ok(failedCard.includes('<span class="pill failed">failed</span>'));
  assert.ok(failedCard.includes(`<span class="small bad">after 3 attempts: ${REASON}</span>`), "and its error, as text");

  // The drawer of a job answers: the job whole, with its prompt to copy and its report a click away.
  const drawer = await served.get(`/api/drawer/job/${job.id}`);
  assert.equal(drawer.status, 200);
  const drawn = body<{ kind: string; id: string; title: string; html: string }>(drawer);
  assert.deepEqual([drawn.kind, drawn.id, drawn.title], ["job", job.id, `${job.id}: ${title}`]);
  assert.ok(drawn.html.includes("<h3>The task</h3>"), "what it asks");
  assert.ok(drawn.html.includes("<pre># Task ") && drawn.html.includes("&quot;apply&quot;."), "its prompt, as text");
  assert.ok(drawn.html.includes(`<a href="/media/${media}">Read it on the page</a>`), "and its report");
  assert.equal((await served.get(`/api/drawer/job/${bad.id}`)).status, 200);
  assert.equal((await served.get("/api/drawer/job/j-9999")).status, 404, "a job that is not there");
});
