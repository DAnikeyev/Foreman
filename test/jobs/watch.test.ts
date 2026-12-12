// The write-set check (§6.2.8): what stood in the folders of a job's files at its lease and what
// stands there at its report. A file that changed there, which neither the job nor a job that ran
// beside it names, refuses the report by name and leaves the attempt to the worker. The check is
// `worker.checkWrites`, on unless the setting says otherwise (§6.23).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, opendirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import type { Dir } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { changeSettings, ConfigError, Refusal } from "../../src/core/index.ts";
import { changedOutside, createQueue, look } from "../../src/jobs/index.ts";
import type { Job } from "../../src/jobs/index.ts";
import { WORKER_SETTINGS, writesAreChecked } from "../../src/transports/index.ts";
import { refusal } from "../core/helpers/check.ts";
import { MINUTE, refused, rig } from "./helpers/queue.ts";
import type { Rig } from "./helpers/queue.ts";

const FOLDER = "company/reports/writer";

/** Puts a file under the root, relative to it. */
function put(r: Rig, path: string, text = "Something.\n"): string {
  const file = join(r.world.root, ...path.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
  return file;
}

function take(path: string): void {
  rmSync(path, { force: true, recursive: true });
}

/** The snapshot kept for a job; undefined when there is none. */
function kept(r: Rig, job: string): string | undefined {
  try {
    return readFileSync(join(r.world.ctx.paths.watch, `${job}.json`), "utf8");
  } catch {
    return undefined;
  }
}

const refusedBecause = (job: Job, files: string, more = 0): string =>
  `${job.id} is not accepted: changed while the job was held, outside the files it names: ${files}${more > 0 ? ` — and ${more} more` : ""}. Put them back as they were, or take away what is new, then report again`;

test("a file added in the folder of a job's files while it is held, which the job does not name: the report is refused and names it; the job keeps its attempt, and the report is accepted once the file is gone", async (t) => {
  const r = rig(t);
  const job = r.task();
  assert.equal(kept(r, job.id), undefined, "nothing is kept before a lease");
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, job.id);
  // What is kept: the files of the folder as they stood, and the attempt they were kept for.
  assert.deepEqual(JSON.parse(kept(r, job.id) ?? "{}").attempt, 1);
  assert.deepEqual(Object.keys(JSON.parse(kept(r, job.id) ?? "{}").files), [], "the folder was not there yet, so nothing stood in it");
  const before = r.kinds();

  r.write(job);
  put(r, `${FOLDER}/notes.md`, "A note the prompt did not ask for.\n");
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, refusedBecause(job, `${FOLDER}/notes.md`));
  // The attempt is the worker's still: nothing of the report was written.
  assert.deepEqual([r.queue.get(job.id)?.status, r.queue.get(job.id)?.attempts, r.queue.get(job.id)?.result], ["leased", 1, null]);
  assert.deepEqual(r.attempts().map((row) => [row.attempt, row.outcome]), [[1, "running"]]);
  assert.deepEqual(r.kinds(), before, "and nothing was written to the log");

  // Under a folder of its own, a file is seen the same way.
  take(join(r.world.root, ...`${FOLDER}/notes.md`.split("/")));
  put(r, `${FOLDER}/drafts/second.md`);
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, refusedBecause(job, `${FOLDER}/drafts/second.md`));
  take(join(r.world.root, ...`${FOLDER}/drafts`.split("/")));
  assert.equal((await r.queue.complete(job.id, job.writes[0])).status, "done");
  assert.equal(kept(r, job.id), undefined, "the snapshot went with the attempt");
});

test("a file of the folder rewritten while the job is held is refused by its size or by its moment alone; one taken away too; a change elsewhere is not looked at", async (t) => {
  // By its size.
  const size = rig(t);
  put(size, `${FOLDER}/old.md`, "Old.\n");
  const first = size.task();
  size.queue.leaseNext({ worker: "ann" });
  size.write(first);
  put(size, `${FOLDER}/old.md`, "Rewritten, and longer than it was.\n");
  await refused(() => size.queue.complete(first.id, first.writes[0]), 409, refusedBecause(first, `${FOLDER}/old.md`));

  // By its moment: written again to the same size, after a moment that is long past.
  const moment = rig(t);
  const standing = put(moment, `${FOLDER}/old.md`, "Old.\n");
  const past = new Date("2020-01-01T00:00:00.000Z");
  utimesSync(standing, past, past);
  const second = moment.task();
  moment.queue.leaseNext({ worker: "ann" });
  moment.write(second);
  put(moment, `${FOLDER}/old.md`, "New.\n");
  await refused(() => moment.queue.complete(second.id, second.writes[0]), 409, refusedBecause(second, `${FOLDER}/old.md`));

  // Taken away.
  const gone = rig(t);
  put(gone, `${FOLDER}/old.md`);
  const third = gone.task();
  gone.queue.leaseNext({ worker: "ann" });
  gone.write(third);
  take(join(gone.world.root, ...`${FOLDER}/old.md`.split("/")));
  await refused(() => gone.queue.complete(third.id, third.writes[0]), 409, refusedBecause(third, `${FOLDER}/old.md`));

  // A change somewhere else of the root is not looked at: the check is of the folders of the job's files alone.
  const elsewhere = rig(t);
  put(elsewhere, "company/notes.md");
  const fourth = elsewhere.task();
  elsewhere.queue.leaseNext({ worker: "ann" });
  elsewhere.write(fourth);
  put(elsewhere, "company/notes.md", "Edited by the operator while the job was held.\n");
  put(elsewhere, "company/config/roles.json", "{}");
  assert.equal((await elsewhere.queue.complete(fourth.id, fourth.writes[0])).status, "done");
});

test("the files the job names are not refused, whoever wrote them; and nor are those of a job that ran beside it, nor one that ended before", async (t) => {
  const r = rig(t);
  const report = "company/reports/writer/first.md";
  const notes = "company/reports/writer/first-notes.md";
  // A job that ended before the others were leased wrote its report into the same folder: it is not beside them.
  const before = r.task();
  const mine = r.task({ writes: [{ path: report, shape: "A report" }, { path: notes, shape: "Notes" }] });
  const hers = r.task();
  r.queue.leaseNext({ worker: "cy" });
  r.write(before);
  await r.queue.complete(before.id, before.writes[0]);
  assert.equal(r.queue.get(before.id)?.status, "done");

  // Two jobs of one folder held at once.
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, mine.id);
  assert.equal(r.queue.leaseNext({ worker: "ben" })?.id, hers.id);
  put(r, report, "# Report\n\nDone.\n");
  put(r, notes, "Notes of the work.\n");
  r.write(hers);
  assert.equal((await r.queue.complete(mine.id, report)).status, "done", "the job's own two files, and the report of the job beside it");
  assert.equal((await r.queue.complete(hers.id, hers.writes[0])).status, "done");
});

test("worker.checkWrites off: nothing is kept at a lease and nothing is said at a report; read from the settings at each of the two", async (t) => {
  // Told so by the caller.
  const told = rig(t, { queue: { checkWrites: () => false } });
  const first = told.task();
  told.queue.leaseNext({ worker: "ann" });
  told.write(first);
  put(told, `${FOLDER}/notes.md`);
  assert.equal(kept(told, first.id), undefined, "nothing was kept");
  assert.equal((await told.queue.complete(first.id, first.writes[0])).status, "done");

  // Read from the settings, as the composition root reads them (§7.13).
  const r = rig(t, { queue: { checkWrites: () => writesAreChecked(r.world.ctx.ledger) } });
  assert.equal(writesAreChecked(r.world.ctx.ledger), true, "on by default");
  const second = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(second);
  put(r, `${FOLDER}/notes.md`);
  await refused(() => r.queue.complete(second.id, second.writes[0]), 409, refusedBecause(second, `${FOLDER}/notes.md`));
  changeSettings(r.world.ctx, [WORKER_SETTINGS], "worker", { checkWrites: false });
  assert.equal((await r.queue.complete(second.id, second.writes[0])).status, "done", "off at the report, the report goes through");

  // Off at the lease: nothing is kept. On again at the report: there is nothing to hold the job to.
  const third = r.task();
  r.queue.leaseNext({ worker: "ben" });
  assert.equal(kept(r, third.id), undefined);
  r.write(third);
  put(r, `${FOLDER}/another.md`);
  changeSettings(r.world.ctx, [WORKER_SETTINGS], "worker", { checkWrites: true });
  assert.equal((await r.queue.complete(third.id, third.writes[0])).status, "done");
});

test("a job without a snapshot, or with one of another attempt, is not held to the check", async (t) => {
  const r = rig(t);
  // Leased before this was built, or around whose files the disk would not say: no file.
  const first = r.task();
  r.queue.leaseNext({ worker: "ann" });
  take(join(r.world.ctx.paths.watch, `${first.id}.json`));
  r.write(first);
  put(r, `${FOLDER}/notes.md`);
  assert.equal((await r.queue.complete(first.id, first.writes[0])).status, "done");

  // A report under a later attempt is not held to what stood at the first.
  const second = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.fail(second.id, "could not write the report");
  assert.equal(kept(r, second.id), undefined, "the snapshot of the first attempt went with it");
  r.world.clock.advance(MINUTE);
  r.queue.leaseNext({ worker: "ben" });
  assert.equal(JSON.parse(kept(r, second.id) ?? "{}").attempt, 2, "and a new one was kept for the second");
  put(r, `${FOLDER}/between.md`, "Written between the two attempts.\n");
  const file = join(r.world.ctx.paths.watch, `${second.id}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), attempt: 1 }));
  r.write(second);
  assert.equal((await r.queue.complete(second.id, second.writes[0])).status, "done", "an attempt is held to what stood at its own lease");

  // One that cannot be read is no fault of the report either.
  const third = r.task();
  r.queue.leaseNext({ worker: "cy" });
  writeFileSync(join(r.world.ctx.paths.watch, `${third.id}.json`), "not JSON");
  r.write(third);
  put(r, `${FOLDER}/third.md`);
  assert.equal((await r.queue.complete(third.id, third.writes[0])).status, "done");
});

test("the snapshot goes with the attempt, however it ends: done, failed, cancelled, or a lease that ran out", (t) => {
  const r = rig(t);
  const done = r.task();
  r.queue.leaseNext({ worker: "ann" });
  assert.ok(kept(r, done.id));
  r.queue.fail(done.id, "could not write the report");
  assert.equal(kept(r, done.id), undefined, "failed");

  const cancelled = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.queue.cancel(cancelled.id);
  // The report of a job asked to be cancelled is the refusal that says so (J7), once the cancellation is written.
  refusal(() => r.queue.fail(cancelled.id, "stopped by the operator"), 409, `${cancelled.id} was cancelled by the operator while it ran`);
  assert.equal(kept(r, cancelled.id), undefined, "cancelled while held");

  const ranOut = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.world.clock.advance(31 * MINUTE);
  r.queue.expire();
  assert.equal(kept(r, ranOut.id), undefined, "the lease ran out");
});

test("more around the files than a snapshot keeps: the look is given up; a folder that is not there holds nothing; a link is not followed", async (t) => {
  const r = rig(t);
  const root = r.world.root;
  assert.deepEqual(look(root, [FOLDER]), {}, "a folder that is not there");
  put(r, `${FOLDER}/a.md`);
  put(r, `${FOLDER}/b.md`);
  put(r, `${FOLDER}/inner/c.md`);
  assert.deepEqual(Object.keys(look(root, [FOLDER]) ?? {}).sort(), [`${FOLDER}/a.md`, `${FOLDER}/b.md`, `${FOLDER}/inner/c.md`]);
  assert.deepEqual(Object.keys(look(root, [FOLDER], [], 3) ?? {}).length, 3, "as many as the most is kept");
  assert.equal(look(root, [FOLDER], [], 2), null, "one more than the most, and the look is given up");
  assert.deepEqual(Object.keys(look(root, [FOLDER, `${FOLDER}/inner`]) ?? {}).sort(), [`${FOLDER}/a.md`, `${FOLDER}/b.md`, `${FOLDER}/inner/c.md`], "a folder named twice is looked at once");

  // A link in the folder is not a file of it, and where it leads is not looked into.
  const outside = join(root, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "far.md"), "Far.\n");
  symlinkSync(outside, join(root, ...`${FOLDER}/link`.split("/")), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(outside, "nearer.md"), "Added behind the link.\n");
  assert.deepEqual(Object.keys(look(root, [FOLDER]) ?? {}).sort(), [`${FOLDER}/a.md`, `${FOLDER}/b.md`, `${FOLDER}/inner/c.md`], "a link in the folder adds nothing");
});

test("what a look leaves out: the state folder, which the kernel writes itself, and .git; a job whose file is at the root has the whole root around it", async (t) => {
  const r = rig(t);
  put(r, "README.md", "# Before\n");
  const job = r.task({ writes: [{ path: "README.md", shape: "The readme" }] });
  put(r, ".git/HEAD", "ref: refs/heads/main\n");
  r.queue.leaseNext({ worker: "ann" });
  const files: Record<string, unknown> = JSON.parse(kept(r, job.id) ?? "{}").files;
  assert.equal("README.md" in files, true);
  assert.equal(Object.keys(files).some((path) => path.startsWith("company/state/") || path.includes(".git")), false, "neither the ledger nor the repository is in it");
  put(r, "README.md", "# After\n");
  put(r, ".git/HEAD", "ref: refs/heads/other\n");
  put(r, ".git/objects/ab/cdef", "an object");
  assert.equal((await r.queue.complete(job.id, "README.md")).status, "done", "a commit is not a file the job wrote");

  // Anywhere in the tree, and by a name.
  put(r, "docs/.git/config", "[core]");
  const second = r.task({ writes: [{ path: "docs/page.md", shape: "A page" }] });
  r.queue.leaseNext({ worker: "ben" });
  put(r, "docs/.git/config", "[core] edited");
  put(r, "docs/page.md", "A page.\n");
  assert.equal((await r.queue.complete(second.id, "docs/page.md")).status, "done");
});

test("more changed than a refusal names: five are named and the rest are counted", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  const files = Array.from({ length: 7 }, (_unused, index) => `${FOLDER}/extra-${index}.md`);
  for (const path of files) put(r, path);
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, refusedBecause(job, files.slice(0, 5).join(", "), 2));
});

test("a queue of another process holds a job to the snapshot the first kept: the snapshot is a file of the company, not of a process", async (t) => {
  const r = rig(t);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  const other = createQueue(r.world.reopen());
  r.write(job);
  put(r, `${FOLDER}/notes.md`);
  await refused(() => other.complete(job.id, job.writes[0]), 409, refusedBecause(job, `${FOLDER}/notes.md`));
});

test("a lease by its id is watched as a lease of the queue is", async (t) => {
  const r = rig(t);
  const job = r.task();
  assert.equal(r.queue.lease(job.id, "page").id, job.id);
  r.write(job);
  put(r, `${FOLDER}/notes.md`);
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, refusedBecause(job, `${FOLDER}/notes.md`));
});

test("a report refused by an accept step keeps its snapshot: the attempt did not end, and the next report is held to the check still", async (t) => {
  let broken = true;
  const r = rig(t, {
    queue: {
      acceptSteps: [
        () => {
          if (broken) throw new Refusal(409, 'section "Follow-ups": the line names no role');
        },
      ],
    },
  });
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  r.write(job);
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, 'section "Follow-ups": the line names no role');
  assert.deepEqual([r.queue.get(job.id)?.status, r.attempts().map((row) => row.outcome)], ["leased", ["running"]]);
  assert.ok(kept(r, job.id), "the snapshot stays: that report undid the end of the attempt with the rest");

  // The step mended, a file added since the lease is what refuses the report; gone, the report goes through.
  broken = false;
  put(r, `${FOLDER}/notes.md`);
  await refused(() => r.queue.complete(job.id, job.writes[0]), 409, refusedBecause(job, `${FOLDER}/notes.md`));
  take(join(r.world.root, ...`${FOLDER}/notes.md`.split("/")));
  assert.equal((await r.queue.complete(job.id, job.writes[0])).status, "done");
  assert.equal(kept(r, job.id), undefined, "and the snapshot goes once that end stands");
});

test("a batch is watched as a lease is: a snapshot for every job of it, and the second held to the check at its report", async (t) => {
  const r = rig(t);
  const first = r.task();
  const second = r.task();
  const taken = r.queue.leaseMany({ worker: "ann" }, 2);
  assert.deepEqual(taken.map((job) => job.id), [first.id, second.id]);
  assert.deepEqual(taken.map((job) => JSON.parse(kept(r, job.id) ?? "{}").attempt), [1, 1]);
  r.write(first);
  r.write(second);
  put(r, `${FOLDER}/notes.md`);
  await refused(() => r.queue.complete(second.id, second.writes[0]), 409, refusedBecause(second, `${FOLDER}/notes.md`));
  take(join(r.world.root, ...`${FOLDER}/notes.md`.split("/")));
  assert.equal((await r.queue.complete(second.id, second.writes[0])).status, "done");
  assert.equal((await r.queue.complete(first.id, first.writes[0])).status, "done");
});

test("a job beside it whose attempt ended between this one's lease and its report: its files are not this one's to answer for", async (t) => {
  const r = rig(t);
  const mine = r.task();
  const hers = r.task();
  assert.equal(r.queue.leaseNext({ worker: "ann" })?.id, mine.id);
  assert.equal(r.queue.leaseNext({ worker: "ben" })?.id, hers.id);
  // Hers ends while mine is held. Her report stood nowhere when the snapshot of mine was kept.
  r.write(hers);
  assert.equal((await r.queue.complete(hers.id, hers.writes[0])).status, "done");
  r.write(mine);
  assert.equal((await r.queue.complete(mine.id, mine.writes[0])).status, "done");
});

test("more around the files at the report than a snapshot keeps: nothing is compared, nothing is said", (t) => {
  const r = rig(t);
  const root = r.world.root;
  put(r, `${FOLDER}/b.md`);
  put(r, `${FOLDER}/c.md`);
  const before = look(root, [FOLDER], [], 2);
  assert.equal(Object.keys(before ?? {}).length, 2, "as many as the most is kept at the lease");
  put(r, `${FOLDER}/a.md`);
  // One more than the most: the look at the report is given up, where a file added would be refused.
  assert.deepEqual(changedOutside(before ?? {}, root, [`${FOLDER}/b.md`], [], [], 2), []);
  assert.deepEqual(changedOutside(before ?? {}, root, [`${FOLDER}/b.md`], [], [], 5000), [`${FOLDER}/a.md`]);
});

test("a job whose file is in the state folder: that folder is the kernel's, and the look leaves it out", async (t) => {
  const r = rig(t);
  const state = r.world.ctx.company.paths.state;
  const job = r.task({ writes: [{ path: `${state}/by-hand.md`, shape: "Notes" }] });
  r.queue.leaseNext({ worker: "ann" });
  assert.deepEqual(JSON.parse(kept(r, job.id) ?? "{}").files, {}, "nothing of it is kept, the ledger and the snapshot itself with the rest");
  put(r, `${state}/by-hand.md`, "By hand.\n");
  assert.equal((await r.queue.complete(job.id, `${state}/by-hand.md`)).status, "done");
});

test("a folder of a job's files that is a link out of the root: where it leads is not looked into, the look is given up, and nothing is kept at the lease", (t) => {
  const r = rig(t);
  const far = mkdtempSync(join(tmpdir(), "foreman-far-"));
  t.after(() => rmSync(far, { recursive: true, force: true }));
  writeFileSync(join(far, "far.md"), "Far.\n");
  const link = join(r.world.root, ...FOLDER.split("/"));
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(far, link, process.platform === "win32" ? "junction" : "dir");
  assert.equal(look(r.world.root, [FOLDER]), null);
  const job = r.task();
  r.queue.leaseNext({ worker: "ann" });
  assert.equal(kept(r, job.id), undefined);
});

test("a folder the disk will not open, or a file it will not size: the look is given up, and never kept in part", (t) => {
  const r = rig(t);
  const root = r.world.root;
  put(r, `${FOLDER}/a.md`);
  put(r, `${FOLDER}/inner/b.md`);
  const real: { open(folder: string): Dir; stamp(file: string): { size: number; mtimeMs: number } } = { open: opendirSync, stamp: statSync };
  const said = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });
  const busy: typeof real = {
    ...real,
    open: (folder) => {
      if (folder.endsWith("inner")) throw said("EBUSY");
      return real.open(folder);
    },
  };
  assert.equal(look(root, [FOLDER], [], 5000, busy), null, "a folder not to be opened");
  const locked: typeof real = {
    ...real,
    stamp: (file) => {
      if (file.endsWith("b.md")) throw said("EPERM");
      return real.stamp(file);
    },
  };
  assert.equal(look(root, [FOLDER], [], 5000, locked), null, "a file not to be sized");
  // A folder that is not there holds nothing still: a job may make it.
  assert.deepEqual(look(root, [`${FOLDER}/made-later`], [], 5000, { ...real, open: () => { throw said("ENOENT"); } }), {});
});

test(".git is left out by its name whatever its case, and as a file too: in a worktree it is one", async (t) => {
  const r = rig(t);
  put(r, "README.md", "# Before\n");
  put(r, ".git", "gitdir: ../.git/worktrees/one\n");
  put(r, "docs/.GIT/config", "[core]");
  const job = r.task({ writes: [{ path: "README.md", shape: "The readme" }] });
  r.queue.leaseNext({ worker: "ann" });
  const files: string[] = Object.keys(JSON.parse(kept(r, job.id) ?? "{}").files);
  assert.equal(files.includes("README.md"), true);
  assert.equal(files.some((path) => path === ".git" || path.startsWith("docs/.GIT/")), false, "neither is in it");
  put(r, ".git", "gitdir: ../.git/worktrees/two\n");
  put(r, "docs/.GIT/config", "[core] edited");
  put(r, "README.md", "# After\n");
  assert.equal((await r.queue.complete(job.id, "README.md")).status, "done");
});

test("whether the check is on is read inside the lease: a stored value that is wrong leases nothing", (t) => {
  const r = rig(t, {
    queue: {
      checkWrites: () => {
        throw new ConfigError('the settings of the ledger: worker.checkWrites must be a boolean (got "no")');
      },
    },
  });
  const job = r.task();
  assert.throws(() => r.queue.leaseNext({ worker: "ann" }), ConfigError);
  assert.deepEqual([r.queue.get(job.id)?.status, r.attempts()], ["queued", []], "no job was leased and no attempt began");
  assert.equal(kept(r, job.id), undefined);
});
