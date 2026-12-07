// `server.json` (§6.21): what a server says of itself once it is up, and what the launcher reads of it.
// It is written through a temporary file and a rename, so that whoever reads it finds one file whole, the
// old or the new. A server removes its own alone: on the root of a company whose server was stopped hard
// it stays, stale, until the launcher removes it and says so.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isRecord } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";

/** What `server.json` holds (§6.21): written by `serve` once it is up, removed at a graceful stop. The launcher alone reads it. */
export interface ServerFile {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  root: string;
  version: string;
}

/** `server.json` as it stands: null when it is not there, or when it is not one. */
export function readServerFile(ctx: Ctx): ServerFile | null {
  try {
    // An editor of Windows saves a byte order mark before the text (as a config file may have, §7.1).
    const raw: unknown = JSON.parse(readFileSync(ctx.paths.server, "utf8").replace(/^\uFEFF/, ""));
    if (!isRecord(raw) || !Number.isInteger(raw.pid) || !Number.isInteger(raw.port) || typeof raw.token !== "string") return null;
    return {
      pid: Number(raw.pid),
      port: Number(raw.port),
      token: raw.token,
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt : "",
      root: typeof raw.root === "string" ? raw.root : "",
      version: typeof raw.version === "string" ? raw.version : "",
    };
  } catch {
    return null;
  }
}

/** Writes `server.json` through a temporary file and a rename (§7.13): whoever reads it finds one file whole, the old or the new. */
export function writeServerFile(ctx: Ctx, file: ServerFile): void {
  mkdirSync(dirname(ctx.paths.server), { recursive: true });
  const temporary = `${ctx.paths.server}.${file.pid}.tmp`;
  // For its owner alone, where the system knows modes (§6.17): the file carries the token, which is the one power of the server.
  writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, ctx.paths.server);
}

/**
 * Removes `server.json` when it is there and `theirs` says it is the file meant. Gives whether one
 * was removed. A server removes its own alone (§7.13): one that another wrote stays, for that server is to be stopped by its token.
 */
export function removeServerFile(ctx: Ctx, theirs: (file: ServerFile) => boolean): boolean {
  const there = readServerFile(ctx);
  if (there === null || !theirs(there)) return false;
  rmSync(ctx.paths.server, { force: true });
  return true;
}
