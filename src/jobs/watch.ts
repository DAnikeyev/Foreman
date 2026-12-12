// The write-set check (§6.2.8): what stood around a job's files when it was leased, and what stands
// there when its report comes. A prompt names the exact files to write and no others (§6.6), and this
// is where code looks — in the folders that hold them, and under those. The look is narrow on purpose:
// nothing else of the root is looked at, so what a person changes elsewhere while a job is held is no
// fault of the worker's.
//
// A snapshot is a file of the state folder, one a job: written once its lease has committed, removed
// once the end of its attempt has stood in the ledger, and read by nothing but the report of that job.
// A job without one is not held to the check — one leased before this was built, one around whose files
// the disk would not say, or one around which there is more than a snapshot keeps.
import { mkdirSync, opendirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { inside, isRecord, readJsonFile, samePath, toRelative } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Changed, Job, LookDisk, Snapshot } from "./types.ts";

/** The most files a snapshot keeps. Around more than that the check is given up for the job. */
export const MOST_STAMPED = 5000;
/** The most files a refusal names; the rest are counted. */
export const MOST_NAMED = 5;

/** The folders looked at for a job: the one each of its files is in, each once. A file at the root has the root. */
export function foldersOf(writes: readonly string[]): string[] {
  return [...new Set(writes.map((path) => dirname(path).split(sep).join("/")))];
}

const disk: LookDisk = {
  open: (folder) => opendirSync(folder),
  stamp: (file) => statSync(file),
};

/** The look was given up: there is more than a snapshot keeps. */
const GIVEN_UP: unique symbol = Symbol("given up");

/** Whether the disk said that nothing of a folder stands — it is not there, or a file is where it should be — so that a job may still make it. */
const notThere = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException | null)?.code ?? "");

/** The path of a file in a folder: at the root it is the name alone. */
const inFolder = (folder: string, name: string): string => (folder === "." ? name : `${folder}/${name}`);

/**
 * Whether a folder is left out of the look: it is a path of `skipped` or lies under one. An entry of
 * `skipped` with no slash is a name, and a folder is left out when it or a folder above it has it.
 */
function leftOut(skipped: readonly string[], folder: string): boolean {
  const parts = folder.split("/");
  return skipped.some((one) => {
    const names = one.split("/");
    if (names.length === 1) return parts.some((part) => samePath(names[0] ?? "", part));
    return names.length <= parts.length && names.every((name, index) => samePath(name, parts[index] ?? ""));
  });
}

/** A name of `skipped`, as one is met in a folder: a folder or a file, for `.git` is a folder in a repository and a file in a worktree. */
const namedIn = (skipped: readonly string[], name: string): boolean => skipped.some((one) => !one.includes("/") && samePath(one, name));

/**
 * What stands under the folders, relative to the root; null when the look was given up. A folder that
 * is not there holds nothing. A folder is left out when it is a path of `skipped`, lies under one, or
 * is named as one of them that is a name, and so is one met below; `skipped` null gives the look up,
 * for then nothing can be left out safely. A link is never followed, and a folder the disk says is not
 * inside the root ends the look.
 */
export function look(root: string, folders: readonly string[], skipped: readonly string[] | null = [], most: number = MOST_STAMPED, ask: LookDisk = disk): Snapshot | null {
  if (skipped === null) return null;
  const files: Snapshot = {};
  let count = 0;
  /** The folders looked at already, as the disk names them: one named twice, or nested in another that was walked, is looked at once. */
  const seen = new Set<string>();
  const walk = (real: string, named: string): void => {
    let dir: ReturnType<LookDisk["open"]>;
    try {
      dir = ask.open(real);
    } catch (error) {
      if (notThere(error)) return;
      throw error;
    }
    try {
      for (;;) {
        const entry = dir.readSync();
        if (entry === null) break;
        const path = inFolder(named, entry.name);
        // A link is not a file of the folder, and where it leads is not looked into.
        if (entry.isSymbolicLink() || namedIn(skipped, entry.name)) continue;
        if (entry.isDirectory()) {
          if (skipped.some((one) => one.includes("/") && samePath(one, path))) continue;
          const within = join(real, entry.name);
          if (seen.has(within)) continue;
          seen.add(within);
          walk(within, path);
        } else if (entry.isFile()) {
          count += 1;
          if (count > most) throw GIVEN_UP;
          files[path] = ask.stamp(join(real, entry.name));
        }
      }
    } finally {
      dir.closeSync();
    }
  };
  try {
    for (const folder of folders) {
      if (leftOut(skipped, folder)) continue;
      // Judged as the disk says the folder leads (§7.1): what is looked at is where it really is.
      const real = inside(root, folder);
      if (seen.has(real)) continue;
      seen.add(real);
      walk(real, folder);
    }
  } catch {
    // The disk would not say, or there is more than a snapshot keeps. Nothing is kept, and never a
    // part: a part would refuse a report for files that never moved.
    return null;
  }
  return files;
}

/** The folders a look leaves out: the state folder, which the kernel writes itself, and `.git` wherever it is, which a commit changes. Null when the state folder cannot be named, for then nothing can be left out safely. */
export function skippedOf(ctx: Ctx): string[] | null {
  try {
    return [toRelative(ctx.root, ctx.paths.state), ".git"];
  } catch {
    return null;
  }
}

const fileOf = (watch: string, job: string): string => join(watch, `${job}.json`);

/** Keeps the snapshot of the attempt the job is on: one file a job, in place of the one of an attempt before. One that cannot be written keeps nothing. */
export function keepWatch(watch: string, job: Job, files: Snapshot): void {
  try {
    mkdirSync(watch, { recursive: true });
    writeFileSync(fileOf(watch, job.id), JSON.stringify({ job: job.id, attempt: job.attempts, files }), "utf8");
  } catch {
    // The job is leased all the same: it is one without a snapshot, and its report is not held to the check.
  }
}

/**
 * The snapshot kept for the attempt the job is on; undefined when there is none a report can be held
 * to — none was kept, it is of another attempt, or it says nothing the check can read.
 */
export function readWatch(watch: string, job: Job): Snapshot | undefined {
  let kept: unknown;
  try {
    kept = readJsonFile(fileOf(watch, job.id), "the snapshot of the lease");
  } catch {
    return undefined;
  }
  if (!isRecord(kept) || kept.attempt !== job.attempts || !isRecord(kept.files)) return undefined;
  const files: Snapshot = {};
  for (const [path, stamp] of Object.entries(kept.files)) {
    if (isRecord(stamp) && typeof stamp.size === "number" && typeof stamp.mtimeMs === "number") files[path] = { size: stamp.size, mtimeMs: stamp.mtimeMs };
  }
  return files;
}

/** Removes the snapshot of a job, with the attempt it was kept for. One that cannot be removed is left: the next lease of the job replaces it. */
export function dropWatch(watch: string, job: string): void {
  try {
    rmSync(fileOf(watch, job), { force: true });
  } catch {
    // Left where it is.
  }
}

/**
 * The files of the folders looked at that are not as they stood while the job was held — added,
 * rewritten or gone — outside the files the job names and those the jobs beside it name. Sorted by path.
 * When there is more around the files now than a snapshot keeps, nothing is said.
 */
export function changedOutside(before: Snapshot, root: string, writes: readonly string[], skipped: readonly string[] | null, beside: readonly (readonly string[])[] = [], most: number = MOST_STAMPED): Changed[] {
  const after = look(root, foldersOf(writes), skipped, most);
  if (after === null) return [];
  const named = [...writes, ...beside.flat()];
  const changed = new Map<string, boolean>();
  for (const [path, stamp] of Object.entries(after)) {
    const was = before[path];
    // A file is known by its size and the moment it was last written, and by nothing else.
    if (was === undefined) changed.set(path, true);
    else if (was.size !== stamp.size || was.mtimeMs !== stamp.mtimeMs) changed.set(path, false);
  }
  for (const path of Object.keys(before)) if (!(path in after)) changed.set(path, false);
  return [...changed]
    .map(([path, added]) => ({ path, added }))
    .filter((one) => !named.some((other) => samePath(other, one.path)))
    .sort((one, other) => (one.path < other.path ? -1 : one.path > other.path ? 1 : 0));
}

/**
 * What a refusal says of the files that changed, and how it is cleared. A file that is new can be
 * taken away. One that stood at the lease cannot be put back by hand: a file is known by the moment it
 * was last written, and that moment is the clock's. So the attempt is failed, and the next one is held
 * to what stands at its own lease. `fail` is how this company fails an attempt.
 */
export function saidOf(changed: readonly Changed[], fail: string): string {
  const paths = changed.map((one) => one.path);
  const more = paths.length - MOST_NAMED;
  const named = `${paths.slice(0, MOST_NAMED).join(", ")}${more > 0 ? ` — and ${more} more` : ""}`;
  if (changed.every((one) => one.added)) {
    return `changed while the job was held, outside the files it names: ${named}. Take ${paths.length === 1 ? "it" : "them"} away, then report again`;
  }
  return `changed while the job was held, outside the files it names: ${named}. Take away what is new, then report again; a file that was rewritten or taken away cannot be put back by hand, for its moment is the clock's: fail the attempt (${fail}), and the next one is held to what stands at its lease`;
}
