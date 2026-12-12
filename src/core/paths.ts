// Every path the kernel touches, and the one rule of them all: nothing it opens may leave the company's
// folder. A config path is checked as text before it is ever used. A path given at run time is
// judged as it is written, and then by where the disk says it leads: a link inside the folder may
// point out of it.
import { lstatSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ForemanError, Refusal } from "./errors.ts";
import type { CompanyConfig, CompanyPaths } from "./types.ts";

/** Names Windows does not give to a file: it opens a device instead, whatever folder they are in. */
const DEVICE = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9]|conin\$|conout\$)(\..*)?$/i;
/** The two systems that find a file whatever the case of its name. */
const CASE_BLIND = process.platform === "win32" || process.platform === "darwin";

/** One name between two separators, as every system reads the same file by it. */
function plainSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false;
  // A colon is a drive, or a second stream of a file on Windows. A dot or a blank at the end is
  // dropped there, so ".. " would go up. A blank at either end is read by nobody as meant.
  if (segment.includes(":") || /[. ]$/.test(segment) || /^\s|\s$/.test(segment)) return false;
  return !DEVICE.test(segment);
}

/** A path as config and prompts write it: relative, forward slashes, no way up, no dot part, no drive. */
export function isPlainRelative(value: string): boolean {
  // The separator of Windows in a config path would be a character of a name everywhere else.
  if (value === "" || value.includes("\\") || value.includes("\0")) return false;
  return value.split("/").every(plainSegment);
}

/** What stands at a path itself, a link and not what it leads to; nothing, when nothing does. */
function standingAt(file: string): Stats | undefined {
  try {
    return lstatSync(file);
  } catch {
    return undefined;
  }
}

/** What `realPath` asks of the disk. A test stands in for a disk that has no such path to give. */
export interface Disk {
  /** The real path of what is there; throws when it is not there, and when the disk will not say. */
  real(path: string): string;
  /** What stands at the path itself, a link and not what it leads to; nothing, when nothing does. */
  standing(path: string): { isSymbolicLink(): boolean } | undefined;
}

const disk: Disk = {
  // The native one gives a name as the disk spells it, so that one file written in another case on
  // a system that ignores case is still seen to be under the root.
  real: (path) => realpathSync.native(path),
  standing: standingAt,
};

/**
 * The real path of a file that may not exist yet: what is there of it is resolved, and the rest is
 * appended. A path that is there and that the disk will not resolve throws, a link that leads
 * nowhere among them: it cannot be followed today, and tomorrow it may lead anywhere.
 */
export function realPath(target: string, ask: Disk = disk): string {
  let current = target;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(ask.real(current), ...rest);
    } catch (error) {
      const standing = ask.standing(current);
      if (standing !== undefined) {
        // There, and the disk does not say where it leads. Its own name is not believed in its place.
        if (standing.isSymbolicLink()) {
          throw new ForemanError("path.dangling", `"${basename(current)}" is a link that leads nowhere: remove the link, or give it a target`);
        }
        const said = error instanceof Error ? error.message : String(error);
        throw new ForemanError(
          "path.unresolved",
          `"${basename(current)}" is there and cannot be resolved (${said}): it cannot be followed safely, so give a plain path under the company folder`,
        );
      }
      // Not there: the first part of it that is, is resolved, and the rest is put back.
      if (dirname(current) === current) return join(current, ...rest);
      rest.unshift(basename(current));
      current = dirname(current);
    }
  }
}

function within(folder: string, file: string): boolean {
  const back = relative(folder, file);
  return back !== ".." && !back.startsWith(`..${sep}`) && !isAbsolute(back);
}

function plainUnder(back: string): boolean {
  // Only the names under the root: the drive letter before them has a colon of its own.
  return back === "" || back.split(sep).every(plainSegment);
}

/** The root and the file as the disk really names them, when the file is under the root. Throws Refusal (403) else. */
function under(root: string, file: string): { root: string; file: string } {
  // A path is shown as it was given, and cut: a path can be long, and a message is read.
  const shown = `'${file.slice(0, 200)}'`;
  if (file.includes("\0")) throw new Refusal(403, `${shown} has a NUL byte: give a path under the root`);
  const notPlain = (): Refusal =>
    new Refusal(403, `${shown} is not a plain path under the company folder: no drive, no device name, no dot or blank at the end of a name`);
  // First as it is written, when that is under the root by name: a device name or a second stream
  // is refused here on every system alike, and not by what each disk happens to say of it.
  const namedRoot = resolve(root);
  const named = resolve(root, file);
  if (within(namedRoot, named) && !plainUnder(relative(namedRoot, named))) throw notPlain();

  let realRoot: string;
  let realFile: string;
  try {
    realRoot = realPath(namedRoot);
    realFile = realPath(named);
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new Refusal(403, `${shown} cannot be resolved under the company folder: ${said}`);
  }
  if (!within(realRoot, realFile)) {
    throw new Refusal(403, `${shown} is outside the company folder: give a path under the root, relative to it or absolute`);
  }
  // And then as the disk names it, for what a link inside the root led to.
  if (!plainUnder(relative(realRoot, realFile))) throw notPlain();
  return { root: realRoot, file: realFile };
}

/** The absolute path of a file under the root, given relative to it or absolute. Throws Refusal (403) when it leaves the root. */
export function inside(root: string, file: string): string {
  return under(root, file).file;
}

/** A file under the root as text: relative, with forward slashes. Throws Refusal (403) when it is outside. */
export function toRelative(root: string, file: string): string {
  const { root: realRoot, file: realFile } = under(root, file);
  return relative(realRoot, realFile).split(sep).join("/");
}

/** Whether two paths name one file: the same text, or the same without case on win32 and darwin. */
export function samePath(a: string, b: string): boolean {
  return CASE_BLIND ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Whether a root that an answer from outside names is the root given (§6.19, §6.21): absolute, and
 * the same folder as the disk names both. Nobody checked the answer, so a path that is not absolute
 * is not a root whatever it would name from here, and one that is nowhere is nobody's.
 */
export function sameRoot(said: string, root: string): boolean {
  if (!isAbsolute(said)) return false;
  try {
    return samePath(realPath(said), realPath(root));
  } catch {
    return false;
  }
}

export function companyPaths(root: string, company: CompanyConfig): CompanyPaths {
  // Every file is resolved on its own: a ledger or a charter that is a link out of the folder is refused here.
  const at = (path: string): string => inside(root, path);
  return {
    company: at("company"),
    roles: at("company/config/roles.json"),
    pipelines: at("company/config/pipeline.json"),
    transports: at("company/config/transports.json"),
    state: at(company.paths.state),
    ledger: at(`${company.paths.state}/foreman.db`),
    log: at(`${company.paths.state}/foreman.log`),
    server: at(`${company.paths.state}/server.json`),
    prompts: at(`${company.paths.state}/prompts`),
    watch: at(`${company.paths.state}/watch`),
    instructions: at(company.paths.instructions),
    automation: at(company.paths.automation),
  };
}
