// The page's live stream (§6.17): server-sent events that say that something changed, and nothing
// more. A change made in this process is told at once by `changed()`, which a listener of the queue,
// of the engine or of the timers calls. A change made by another process is seen by a look at the
// ledger: `PRAGMA data_version` moves when another connection commits, and never when this one does,
// so a write of this process is told once and not twice.
import type { IncomingMessage, ServerResponse } from "node:http";
import { iso, queryOne } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { headersOf } from "./security.ts";

export interface StreamOptions {
  /** How often the ledger is looked at, in ms. */
  lookMs: number;
  /** How often a comment line keeps the stream alive, in ms. */
  pingMs: number;
  /** What is wrong with a look is said here, once per message: the next look tries again. */
  log(line: string): void;
}

export interface Stream {
  /** Answers one page with the stream and holds it open until the page goes or the server closes. */
  open(req: IncomingMessage, res: ServerResponse): void;
  /** Says that something changed in this process: one `change` goes out at once. */
  changed(): void;
  pages(): number;
  /** Ends every stream. No look is made after it. */
  close(): void;
}

/** A line of the stream, as the page's `EventSource` reads it. */
function event(name: "hello" | "change", at: number): string {
  return `event: ${name}\ndata: ${JSON.stringify({ now: iso(at) })}\n\n`;
}

export function createStream(ctx: Ctx, options: StreamOptions): Stream {
  const pages = new Set<ServerResponse>();
  /** The `data_version` the last good look saw; null before the first. */
  let seen: number | null = null;
  let told = false;
  let looking = false;
  let stopped = false;
  let lastSaid: string | undefined;

  const version = (): number => Number(queryOne(ctx.ledger, "PRAGMA data_version")?.data_version);

  function say(error: unknown): void {
    const line = error instanceof Error ? error.message : String(error);
    if (line === lastSaid) return;
    lastSaid = line;
    options.log(`the live stream cannot read the ledger (${line}): what another process changed is seen by the next look that can`);
  }

  /** Writes a line to every page that is still there: a page that went is dropped by its own close. */
  function toPages(write: (page: ServerResponse) => void, one?: ServerResponse): void {
    for (const page of one === undefined ? [...pages] : [one]) {
      if (!page.destroyed && !page.writableEnded) write(page);
    }
  }

  /**
   * One look. At most one `change` goes out per look, whether this process changed, or another, or
   * both; and the first look only learns where the ledger stands.
   */
  function look(): void {
    if (stopped) return;
    let moved = told;
    told = false;
    try {
      const now = version();
      if (seen !== null && now !== seen) moved = true;
      seen = now;
      lastSaid = undefined;
    } catch (error) {
      say(error);
    }
    if (moved) toPages((page) => page.write(event("change", ctx.clock())));
  }

  // The looks and the pings never hold a process up by themselves: a process ends when its server has.
  const looks = setInterval(look, options.lookMs);
  looks.unref();
  const pings = setInterval(() => toPages((page) => page.write(": ping\n\n")), options.pingMs);
  pings.unref();
  look();

  return {
    open(_req, res) {
      // No timeout is set on the socket: the stream is open for as long as the page is.
      res.writeHead(200, { ...headersOf("text/event-stream; charset=utf-8"), Connection: "keep-alive" });
      res.flushHeaders();
      pages.add(res);
      res.on("close", () => pages.delete(res));
      res.on("error", () => pages.delete(res));
      res.write(event("hello", ctx.clock()));
    },
    changed() {
      if (stopped) return;
      told = true;
      // At once, and once for all the changes of one turn of the event loop.
      if (looking) return;
      looking = true;
      setImmediate(() => {
        looking = false;
        look();
      });
    },
    pages: () => pages.size,
    close() {
      if (stopped) return;
      stopped = true;
      clearInterval(looks);
      clearInterval(pings);
      for (const page of pages) page.end();
      pages.clear();
    },
  };
}
