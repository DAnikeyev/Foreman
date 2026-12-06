// What keeps a stranger from the one power the server has, making a worker run a prompt (§6.17): the
// loopback address, the name a request asks the server by, the token on every POST, the weight and the
// shape of a body, and the headers of every answer. Nothing here knows a route: the server asks, and
// this says yes or no, with the message the contract gives.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { ConfigError } from "../core/index.ts";

/** The one address the server is bound to: the loopback of IPv4, and nothing else. */
export const LOOPBACK = "127.0.0.1";

/** A request the server itself refuses: its host, its method, its token, its body, its path, a file. `status` is the HTTP status it is answered with. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "HttpError";
  }
}

/** The token of a server: 24 random bytes in hex, new at every start unless one is given. */
export function makeToken(): string {
  return randomBytes(24).toString("hex");
}

/** A token travels in a header, so it is made of what a header carries: visible characters, and no blank. */
const CARRIED = /^[\x21-\x7e]+$/;

/** A token given by a caller that no request could carry is refused here, and not on every POST of a server that runs with it. Throws ConfigError. */
export function checkToken(token: unknown): void {
  if (typeof token !== "string" || !CARRIED.test(token)) {
    throw new ConfigError("a token must be made of visible characters only, with no blank, as the one the server makes itself");
  }
}

/**
 * Whether the request carries the token, in a time that does not depend on where the two differ. Both
 * are hashed first: then a token of another length takes as long as one of the same length, and the
 * time tells nobody how much of the token was right.
 */
export function carriesToken(given: unknown, token: string): boolean {
  if (typeof given !== "string") return false;
  const digest = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(digest(given), digest(token));
}

/** §6.17: the request must name the server as it is reached on this machine. */
export function namesLoopback(host: unknown, port: number): boolean {
  return host === `${LOOPBACK}:${port}` || host === `localhost:${port}`;
}

/** What a request asked for. */
export interface Target {
  /** The path as it came, before the question mark and still encoded. */
  encoded: string;
  /** The path decoded, each part on its own, and the query taken off: `/api/jobs/j-1`. */
  path: string;
  /** The parts between the slashes, each decoded by itself: an encoded slash is a character of a name. */
  segments: string[];
  query: URLSearchParams;
}

/**
 * Reads the request target without making it another path. A URL parser resolves `..`, and so turns
 * `/media/../x` into `/x` before anybody could see it; here the target is split as it came, and the
 * way up is left in sight for the route that refuses it.
 */
export function readTarget(raw: string): Target {
  const cut = raw.indexOf("?");
  const encoded = cut === -1 ? raw : raw.slice(0, cut);
  const segments: string[] = [];
  try {
    for (const part of encoded.split("/").slice(1)) segments.push(part === "" ? "" : decodeURIComponent(part));
  } catch {
    throw new HttpError(400, "the path cannot be decoded: give plain characters, or their UTF-8 encoding in percents");
  }
  const path = segments.join("/");
  return { encoded, path: path === "" ? "/" : `/${path}`, segments, query: new URLSearchParams(cut === -1 ? "" : raw.slice(cut + 1)) };
}

/** The bytes of the body of a POST, read to its end. At most `most` are kept; past that the rest is only read, and the request is refused once it ended, so that the answer reaches the one who sent it. */
export function readBody(req: IncomingMessage, most: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    const tooLarge = (): void => reject(new HttpError(413, "the body is too large"));
    req.on("data", (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      // Nothing over the limit is kept: the limit is what stands between a request and the memory.
      if (size <= most) chunks.push(chunk);
      else {
        over = true;
        chunks.length = 0;
      }
    });
    req.on("end", () => (over ? tooLarge() : resolve(Buffer.concat(chunks))));
    // A body that ended before it was whole is answered on a socket that is going: nothing turns on it.
    req.on("error", () => (over ? tooLarge() : reject(new HttpError(400, "the body ended before it was whole"))));
    req.on("aborted", () => reject(new HttpError(400, "the body ended before it was whole")));
  });
}

/** The body as the routes take it: a JSON object. Empty is `{}`. */
export function parseBody(bytes: Buffer): Record<string, unknown> {
  const text = bytes.toString("utf8");
  // A body of blanks is no body, as an empty one is: nobody meant a JSON value by it.
  if (text.trim() === "") return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, "the body is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "the body must be a JSON object");
  return value as Record<string, unknown>;
}

/** What no answer of this server lets a browser do: keep a copy, read a type into another, tell another site where a request came from, or run anything from another origin. */
const SAFE: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

/** The headers of an answer, with the type of what it carries. One policy for every answer: no route has to remember to add one. */
export function headersOf(type: string): Record<string, string> {
  return { ...SAFE, "Content-Type": type };
}

/** Answers JSON, with its length said: a client then knows the answer whole without the connection ending. A response whose head went out already is only ended: nothing can be taken back. */
export function sendJson(res: ServerResponse, status: number, body: unknown, more: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const text = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, { ...headersOf("application/json; charset=utf-8"), ...more, "Content-Length": text.length });
  res.end(text);
}

/** The reason on the status line of the three answers a request that cannot be read gets. */
const REASONS: Record<number, string> = { 400: "Bad Request", 408: "Request Timeout", 431: "Request Header Fields Too Large" };

/** What a request that Node itself could not read is refused with, or undefined when nothing can be said on that socket: its client went. */
function unreadable(code: string | undefined): [status: number, message: string] | undefined {
  if (code === "HPE_HEADER_OVERFLOW") return [431, "the headers of the request are too large"];
  // The end of a request that was not whole is the client's going, not a request to refuse.
  if (code?.startsWith("HPE_") && code !== "HPE_INVALID_EOF_STATE") return [400, "the request is not valid HTTP"];
  // What Node says when its own limit of time on a request ran out.
  if (code === "ERR_HTTP_REQUEST_TIMEOUT") return [408, "the request did not come in time"];
  return undefined;
}

/**
 * A request Node itself cannot read never reaches a route: a line that is no HTTP, a header too
 * large, a request that did not come in time. It is answered as every error is (§6.16), with the
 * headers of every answer. A socket whose client went is only closed.
 */
export function refuseClient(error: NodeJS.ErrnoException, socket: Duplex): void {
  const refusal = unreadable(error.code);
  if (refusal === undefined || socket.destroyed || !socket.writable) {
    socket.destroy();
    return;
  }
  const [status, message] = refusal;
  const text = Buffer.from(JSON.stringify({ ok: false, error: message }), "utf8");
  const lines = [`HTTP/1.1 ${status} ${REASONS[status]}`, ...Object.entries(headersOf("application/json; charset=utf-8")).map(([name, value]) => `${name}: ${value}`), `Content-Length: ${text.length}`, "Connection: close"];
  socket.end(Buffer.concat([Buffer.from(`${lines.join("\r\n")}\r\n\r\n`, "utf8"), text]));
}
