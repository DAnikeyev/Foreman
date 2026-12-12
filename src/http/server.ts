// The loopback server (§6.16, §6.17): one `http.Server` on 127.0.0.1, and the dispatch that answers
// every request. The checks come before any work, each with the message the contract gives: the host,
// the method, the token of a POST, and only then the route, the body and what answers. Every answer is
// JSON with `ok`, or a file; every error is one JSON object.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, ForemanError, readSettings, Refusal } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { createWorkerSteps } from "../transports/index.ts";
import { only, shown } from "./handlers.ts";
import type { Deps, Row } from "./handlers.ts";
import { findRow, readModuleRoutes } from "./routes.ts";
import { carriesToken, checkToken, headersOf, HttpError, LOOPBACK, makeToken, namesLoopback, parseBody, readBody, readTarget, refuseClient, sendJson } from "./security.ts";
import type { Target } from "./security.ts";
import { checkCards, checkSlices, kernelAndSlices, saysOfItself, stateAndSlices } from "./state.ts";
import type { StatePartsBeforeCards } from "./state.ts";
import { media, page, pageFile, rangeOf, sendMedia } from "./static.ts";
import type { Bytes } from "./static.ts";
import { createStream } from "./stream.ts";
import type { Stream } from "./stream.ts";
import type { Card, DrawerCard, HttpHandle, HttpOptions, MainCard, StateDocument } from "./types.ts";

/** The values of the options the contract gives (§7.10). */
export const DEFAULT_HTTP_LOOK_MS: number = 500;
export const DEFAULT_STREAM_PING_MS: number = 15000;

/** Where the page's files are: the folder `web` beside this module's own, in a checkout and once built. */
const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "web");

/** An interval of the options: what is not a number above zero is the default. */
function positive(given: number | undefined, fallback: number): number {
  return typeof given === "number" && Number.isFinite(given) && given > 0 ? given : fallback;
}

/** The status a failure is answered with, and whether it is the server's own fault, which is said on stderr. */
function failureOf(error: unknown): { status: number; message: string; said: boolean } {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof HttpError) return { status: error.status, message, said: false };
  if (error instanceof Refusal) return { status: error.status, message, said: false };
  // A wrong config file or a wrong stored setting is named by its message, and the operator fixes that.
  if (error instanceof ConfigError) return { status: 400, message, said: false };
  return { status: 500, message, said: true };
}

/** The body of an ok answer beside `ok` (§6.16). `ok` is written last: whatever a handler answered, the answer says that it is ok. */
function envelope(answer: unknown): Record<string, unknown> {
  if (answer === undefined) return { ok: true };
  if (typeof answer === "object" && answer !== null && !Array.isArray(answer)) return { ...(answer as Record<string, unknown>), ok: true };
  return { value: answer, ok: true };
}

function sendBytes(res: ServerResponse, file: Bytes): void {
  res.writeHead(200, { ...headersOf(file.type), "Content-Length": file.bytes.length });
  res.end(file.bytes);
}

/** Listens on 127.0.0.1, and resolves when it does. Throws `port {n} is taken` when the port is taken; then nothing of the server remains, and no handle keeps a process alive. */
export async function createHttp(ctx: Ctx, options: HttpOptions): Promise<HttpHandle> {
  // Read and refused before anything is started: an option that is wrong leaves no server behind (§7.13).
  if (options.token !== undefined) checkToken(options.token);
  checkCards(options.cards);
  checkSlices(options.slices);
  const modules = readModuleRoutes(options.routes);
  const wanted = options.port ?? ctx.company.server.port;
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 65_535) throw new ConfigError(`port must be a whole number from 0 to 65535 (got ${shown(wanted)})`);

  const token = options.token ?? makeToken();
  const webDir = options.webDir ?? WEB;
  const most = ctx.company.limits.bodyBytes;
  const tokenHeader = ctx.company.tokenHeader.toLowerCase();
  const self = (): StateDocument["app"] => saysOfItself(ctx, { pid: options.pid ?? process.pid, startedAt: options.startedAt ?? ctx.clock() });
  const main = options.cards.filter((card: Card): card is MainCard => card.slot === "main");
  const drawers = new Map(options.cards.filter((card: Card): card is DrawerCard => card.slot === "drawer").map((card) => [card.kind, card]));

  /** What the document is built from on this ask (§6.19): the ledger, and what the composition root gave. */
  const parts = (): StatePartsBeforeCards => ({
    queue: options.queue,
    timers: options.timers,
    settings: readSettings(ctx.ledger, options.settingsSections),
    health: options.views.health(),
    transport: options.views.transport(),
    transports: options.views.transports(),
    app: self(),
    settingsSections: options.settingsSections,
    slices: options.slices,
  });
  /** The workers come through the view the composition root gave; `buildState`, called alone, reads their table itself. */
  const withWorkers = (built: { state: StateDocument }): StateDocument => ({ ...built.state, workers: options.views.workers() });
  const deps: Deps = {
    queue: options.queue,
    timers: options.timers,
    workerSteps: createWorkerSteps(ctx, options.queue),
    wakeWorker: options.wakeWorker ?? null,
    settingsSections: options.settingsSections,
    views: options.views,
    drawers,
    self,
    state: () => withWorkers(stateAndSlices(ctx, { ...parts(), cards: main })),
    before: (): { state: StateDocument; slices: Readonly<Record<string, unknown>> } => {
      const { state, slices } = kernelAndSlices(ctx, parts());
      return { state: withWorkers({ state }), slices };
    },
  };

  let port = wanted;
  let stream: Stream | undefined;
  let closing: Promise<void> | undefined;

  /** What the composition root does after an answer was made. A refusal there must not make that answer look refused. */
  function afterwards(work: () => unknown, what: string): void {
    const said = (error: unknown): void => console.error(`http: ${what}: ${error instanceof Error ? error.message : String(error)}`);
    try {
      Promise.resolve(work()).catch(said);
    } catch (error) {
      said(error);
    }
  }

  /** One kernel row: its body, its handler, and what follows. */
  async function kernel(row: Row, params: Record<string, string>, target: Target, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (row.special === "stream") {
      stream?.open(req, res);
      return;
    }
    const body = req.method === "POST" ? parseBody(await readBody(req, most)) : {};
    if (row.special === "stop") {
      only(body, [], "POST /api/stop");
      // Answered first, and stopped once the answer went out (§6.21).
      res.once("finish", () => afterwards(() => options.actions.stop(), "the server could not be stopped"));
    }
    const answer = row.handle === undefined ? {} : await row.handle({ ctx, deps, params, query: target.query, body });
    sendJson(res, 200, envelope(answer));
    // A change made through the server ends with a look of the engine (§4).
    if (row.method === "POST" && row.special !== "stop") afterwards(() => options.actions.wake(), "the engine could not be woken");
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    // What is asked, for the log of a failure: the address as it came, then the path once it is read. This request's own, whatever another asks meanwhile.
    let asked: string = req.url ?? "/";
    try {
      // The host first: it stops a page of another site from being read under its own name.
      if (!namesLoopback(req.headers.host, port)) throw new HttpError(403, "the server answers only on its own address");
      if (method !== "GET" && method !== "POST") throw new HttpError(405, "only GET and POST are answered");
      const target = readTarget(req.url ?? "/");
      asked = target.path;
      // The token on every POST, before its route is looked for: a route nobody has is not named to a request without it.
      if (method === "POST" && !carriesToken(req.headers[tokenHeader], token)) throw new HttpError(403, `a POST needs the token in the ${ctx.company.tokenHeader} header`);
      if (method === "GET") {
        if (target.path === "/") return sendBytes(res, page(webDir, token, ctx.company.tokenHeader));
        const file = pageFile(webDir, target.path);
        if (file !== undefined) return sendBytes(res, file);
        if (target.encoded.startsWith("/media/")) {
          const found = media(ctx, target.encoded.slice("/media/".length));
          return sendMedia(res, found, rangeOf(req.headers.range, found.size));
        }
      }
      if (!target.path.startsWith("/api/")) throw new HttpError(404, `no route: ${method} ${target.path}`);
      const found = findRow(method, target);
      if (found !== undefined) return await kernel(found.row, found.params, target, req, res);
      const route = modules.get(`${method} ${target.path}`);
      if (route === undefined) throw new HttpError(404, `no route: ${method} ${target.path}`);
      const body = method === "POST" ? parseBody(await readBody(req, most)) : {};
      sendJson(res, 200, envelope(await route.handle({ ctx, body, query: target.query })));
      if (method === "POST") afterwards(() => options.actions.wake(), "the engine could not be woken");
    } catch (error) {
      const failure = failureOf(error);
      if (failure.said) console.error(`http: ${method} ${asked}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      // A body over the limit ends its connection: the rest of it was read for nothing, and none of it is kept.
      sendJson(res, failure.status, { ok: false, error: failure.message }, failure.status === 413 ? { Connection: "close" } : {});
    }
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // What is written to a response whose request went away is no error of the server's.
    res.on("error", () => undefined);
    void serve(req, res).catch((error: unknown) => console.error(`http: ${error instanceof Error ? error.stack ?? error.message : String(error)}`));
  });
  // A request Node itself cannot read never reaches a route: it is answered as every error is.
  server.on("clientError", refuseClient);

  await new Promise<void>((resolve, reject) => {
    const refused = (error: NodeJS.ErrnoException): void => {
      // Nothing of the server remains: no listener, no socket, and no handle that keeps a process alive.
      server.close();
      reject(error.code === "EADDRINUSE" ? new ForemanError("port.taken", `port ${wanted} is taken`) : new ForemanError("port.unavailable", `port ${wanted} cannot be listened on: ${error.message}`));
    };
    server.once("error", refused);
    server.listen(wanted, LOOPBACK, () => {
      server.removeListener("error", refused);
      resolve();
    });
  });
  const address = server.address();
  // The one bind of the kernel is the loopback's (§6.17, rule 1): were the socket found on another address, the server would not run on it.
  if (address === null || typeof address === "string" || address.address !== LOOPBACK) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new ForemanError("port.address", `the server was bound to ${JSON.stringify(address)}: it is bound to ${LOOPBACK} and to nothing else`);
  }
  port = address.port;
  stream = createStream(ctx, {
    lookMs: positive(options.lookMs, DEFAULT_HTTP_LOOK_MS),
    pingMs: positive(options.pingMs, DEFAULT_STREAM_PING_MS),
    log: (line) => console.error(`http: ${line}`),
  });

  return {
    url: `http://${LOOPBACK}:${port}`,
    port,
    token,
    pages: () => stream?.pages() ?? 0,
    changed: () => stream?.changed(),
    close: () => {
      if (closing !== undefined) return closing;
      stream?.close();
      // The server is closed and then every connection is cut, the streams with them: neither waits for the other.
      closing = new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
