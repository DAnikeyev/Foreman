// The write-set check (§6.2.8): what stood around a job's files when it was leased, and what stands
// there when its report comes. A prompt names the exact files to write and no others (§6.6), and this
// is where code looks — in the folders that hold them, and under those. The look is narrow on purpose:
// nothing else of the root is looked at, so what a person changes elsewhere while a job is held is no
// fault of the worker's.
//
// A snapshot is a file of the state folder, one a job: written after its lease, removed when its
// attempt ends, and read by nothing but the report of that job. A job without one is not held to the
// check — one leased before this was built, one whose files could not be looked at, or one around
// which there is more than a snapshot keeps.
import { mkdirSync, opendirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Dir } from "node:fs";
import { dirname, join, sep } from "node:path";
import { isRecord, readJsonFile, samePath, toRelative } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import type { Job } from "./types.ts";

/** One file as it stood: how big it is, and when it was last written. */
export interface Stamp {
  size: number;
  mtimeMs: number;
}

/** The files that stood in the folders looked at, by their path relative to the root. */
export type Snapshot = Record<string, Stamp>;

/** The most files a snapshot keeps. Around more than that the check is given up for the job. */
export const MOST_STAMPED = 5000;
/** The most files a refusal names; the rest are counted. */
export const MOST_NAMED = 5;

/** The folders looked at for a job: the one each of its files is in, each once. A file at the root has the root. */
export function foldersOf(writes: readonly string[]): string[] {
  return [...new Set(writes.map((path) => dirname(path).split(sep).join("/")))];
}

/** The look was given up: there is more than a snapshot keeps, or the disk would not say. */
const GIVEN_UP: unique symbol = Symbol("given up");

const under = (root: string, path: string): string => join(root, ...path.split("/"));
/** The path of a file in a folder: at the root it is the name alone. */
const inFolder = (folder: string, name: string): string => (folder === "." ? name : `${folder}/${name}`);

/**
 * What stands under the folders, relative to the root; null when the look was given up. A folder that
 * is not there holds nothing. A folder is left out when a path of `skipped` is its path, or when a
 * name of it — one with no slash — is its name; a link is never followed.
 */
export function look(root: string, folders: readonly string[], skipped: readonly string[] = [], most: number = MOST_STAMPED): Snapshot | null {
  const files: Snapshot = {};
  let count = 0;
  const walk = (folder: string): void => {
    let dir: Dir;
    try {
      dir = opendirSync(under(root, folder));
    } catch {
      // Not there, or not to be opened: nothing of it is kept.
      return;
    }
    try {
      for (;;) {
        let entry: ReturnType<Dir["readSync"]>;
        try {
          entry = dir.readSync();
        } catch {
          // The disk stopped saying: the look is given up rather than kept in part.
          throw GIVEN_UP;
        }
        if (entry === null) break;
        const path = inFolder(folder, entry.name);
        // A link is not a file of the folder, and where it leads is not looked into.
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (skipped.some((one) => (one.includes("/") ? samePath(one, path) : one === entry.name))) continue;
          walk(path);
        } else if (entry.isFile()) {
          count += 1;
          if (count > most) throw GIVEN_UP;
          try {
            const stat = statSync(under(root, path));
            files[path] = { size: stat.size, mtimeMs: stat.mtimeMs };
          } catch {
            // It went away as it was looked at: nothing stands there.
          }
        }
      }
    } finally {
      dir.closeSync();
    }
  };
  try {
    for (const folder of folders) walk(folder);
  } catch (error) {
    if (error !== GIVEN_UP) throw error;
    // Nothing is kept, and the job is not held to the check.
    return null;
  }
  return files;
}

/** The folders a look leaves out: the state folder, which the kernel writes itself, and `.git` wherever it is, which a commit changes. */
export function skippedOf(ctx: Ctx): string[] {
  return [toRelative(ctx.root, ctx.paths.state), ".git"];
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
 * The files that changed in the folders looked at while the job was held — written, added or gone —
 * outside the files the job names and those the jobs beside it name. Paths relative to the root, sorted.
 * When there is more around the files now than a snapshot keeps, nothing is said.
 */
export function changedOutside(before: Snapshot, root: string, writes: readonly string[], skipped: readonly string[], beside: readonly (readonly string[])[] = []): string[] {
  const after = look(root, foldersOf(writes), skipped);
  if (after === null) return [];
  const named = [...writes, ...beside.flat()];
  const changed = new Set<string>();
  for (const [path, stamp] of Object.entries(after)) {
    const was = before[path];
    if (was === undefined || was.size !== stamp.size || was.mtimeMs !== stamp.mtimeMs) changed.add(path);
  }
  for (const path of Object.keys(before)) if (!(path in after)) changed.add(path);
  return [...changed].filter((path) => !named.some((one) => samePath(one, path))).sort();
}

/** What a refusal says of the files that changed. */
export function saidOf(changed: readonly string[]): string {
  const more = changed.length - MOST_NAMED;
  return `changed while the job was held, outside the files it names: ${changed.slice(0, MOST_NAMED).join(", ")}${more > 0 ? ` — and ${more} more` : ""}. Put them back as they were, or take away what is new, then report again`;
}
