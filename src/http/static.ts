// What the server gives as a file and not as JSON (§6.16, §6.17): the page with the token in it, the
// page's own files, and the reports as media, one range at a time. A file is opened only from the one
// folder that is its own: a name is judged in full before the disk is asked anything.
import { createReadStream, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { inside, Refusal } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { headersOf, HttpError, sendJson } from "./security.ts";

/** The two marks of the page that the server fills (§7.2). */
const TOKEN_MARK = "__FOREMAN_TOKEN__";
const HEADER_MARK = "__FOREMAN_TOKEN_HEADER__";

const MARKUP: Record<string, string> = { "&": "&amp;", '"': "&quot;", "<": "&lt;" };

/** A text put in an attribute's value, so that the page reads it back exactly as it was given. */
function attribute(text: string): string {
  return text.replace(/[&"<]/g, (sign) => MARKUP[sign] ?? sign);
}

/** A file as it goes out: its bytes, and the type it is sent as. */
export interface Bytes {
  bytes: Buffer;
  type: string;
}

/** The page, with the token and the name of its header in its two meta tags. Only a script of the same origin reads them (§6.17). */
export function page(webDir: string, token: string, tokenHeader: string): Bytes {
  const file = join(webDir, "index.html");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    // Said here, where the operator looks: the build copies the page's files next to the server's module.
    throw new HttpError(500, `the page is not there: ${file}. A built package carries its page's files beside the server's module`);
  }
  return { bytes: Buffer.from(text.replaceAll(TOKEN_MARK, attribute(token)).replaceAll(HEADER_MARK, attribute(tokenHeader)), "utf8"), type: "text/html; charset=utf-8" };
}

/** A file of the page's own folder, asked for by its plain name (§6.16). The name has no slash in it, so it cannot leave that folder. */
const PAGE_FILE = /^\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(js|css)$/;

/** One static file of the page: `/{name}.js` or `/{name}.css`. Undefined for any other path; 404 when the file is not there. */
export function pageFile(webDir: string, path: string): Bytes | undefined {
  if (!PAGE_FILE.test(path)) return undefined;
  try {
    const file = join(webDir, path.slice(1));
    if (!statSync(file).isFile()) throw new Error("a folder where a file was asked for");
    return { bytes: readFileSync(file), type: path.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8" };
  } catch {
    throw new HttpError(404, `no such file: ${path}`);
  }
}

/** Where the media come from, relative to the root: the reports, and nothing else (D47). */
const REPORTS = "company/reports";

/** Only these are served (§6.17): text that is shown, never run, and images, sound and video. A file of another kind is not a media file, whatever folder it is in. */
const TYPES: Record<string, string> = {
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

/** A file under the reports that the server may send. */
export interface Media {
  file: string;
  size: number;
  type: string;
}

/** The media a target names, after the rules that a name can break (§6.17): a path that leaves the reports folder is 403, a kind that is not served and a file that is not there are 404. */
export function media(ctx: Ctx, encoded: string): Media {
  // Decoded as one path, where the target was decoded part by part already: an encoded slash is a slash.
  const asked = decodeURIComponent(encoded);
  const shown = asked.length > 200 ? `${asked.slice(0, 200)}…` : asked;
  let file: string;
  try {
    file = inside(join(ctx.root, REPORTS), asked);
  } catch (error) {
    // What foundation refuses is a path it cannot keep under the folder: a way up, a drive, a link out.
    if (!(error instanceof Refusal)) throw error;
    throw new HttpError(403, `"${shown}" is outside the reports folder`);
  }
  const type = TYPES[extname(asked).toLowerCase()];
  if (type === undefined) throw new HttpError(404, "not a media file");
  let size: number;
  try {
    const stat = statSync(file);
    if (!stat.isFile()) throw new Error("a folder where a file was asked for");
    size = stat.size;
  } catch {
    throw new HttpError(404, `no such file: ${shown}`);
  }
  return { file, size, type };
}

/** What a `Range` header asks of a file: the whole of it, one part of it, or a part that is not in it. */
export type Range = { kind: "whole" } | { kind: "part"; start: number; end: number } | { kind: "past" };

const WHOLE: Range = { kind: "whole" };
const PAST: Range = { kind: "past" };

/**
 * One range, in bytes, as a player that seeks asks for it: `bytes=a-b`, `bytes=a-` to the end, or
 * `bytes=-n` for the last n bytes. Anything else is passed over and the whole file is answered (RFC
 * 9110, §14.2): several ranges, another unit, or an end before its start. A first byte that is not in
 * the file is the one range that is refused.
 */
export function rangeOf(header: string | undefined, size: number): Range {
  if (header === undefined) return WHOLE;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return WHOLE;
  const [, from, to] = match;
  const last = Number(to);
  if (from === "") {
    if (to === "") return WHOLE;
    return last === 0 || size === 0 ? PAST : { kind: "part", start: Math.max(0, size - last), end: size - 1 };
  }
  const start = Number(from);
  if (start >= size) return PAST;
  if (to !== "" && last < start) return WHOLE;
  return { kind: "part", start, end: to === "" ? size - 1 : Math.min(last, size - 1) };
}

/** Sends a media file, whole or as the one range asked. A range past the end is 416, with the size of the file said in the way a player reads. */
export function sendMedia(res: ServerResponse, media: Media, range: Range): void {
  if (range.kind === "past") {
    sendJson(res, 416, { ok: false, error: `the range asks for bytes past the end of the file: it is ${media.size} bytes` }, { "Content-Range": `bytes */${media.size}` });
    return;
  }
  const headers = { ...headersOf(media.type), "Accept-Ranges": "bytes" };
  if (range.kind === "whole") res.writeHead(200, { ...headers, "Content-Length": media.size });
  else res.writeHead(206, { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${media.size}`, "Content-Length": range.end - range.start + 1 });
  // A file that cannot be read to its end, or that changed while it was read, ends the answer where it is: its head went out already.
  const stream = createReadStream(media.file, range.kind === "whole" ? undefined : { start: range.start, end: range.end });
  stream.on("error", () => res.destroy()).pipe(res);
}
