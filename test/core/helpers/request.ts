// One request to the server of a test, over the loopback. The tests of the areas that have a server
// ask it with this, so that a test needs no framework.

import { request as send } from "node:http";

export interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  bytes: Buffer;
}

/** The header the company file names for the token when it says nothing. */
const TOKEN_HEADER = "X-Foreman-Token";
/** A server that took a request and never answered ends a test here, and does not hold it for ever. */
const SILENCE_MS = 30_000;

/** One request to the loopback, with the path exactly as given. */
export function request(port: number, method: string, path: string, options?: { token?: string; body?: unknown; headers?: Record<string, string> }): Promise<Answer> {
  const given = options ?? {};
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...given.headers };
    if (given.token !== undefined) headers[TOKEN_HEADER] = given.token;
    const body = given.body === undefined ? undefined : typeof given.body === "string" ? given.body : JSON.stringify(given.body);
    if (body !== undefined) headers["Content-Type"] ??= "application/json";
    const outgoing = send({ host: "127.0.0.1", port, method, path, headers }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("error", reject);
      incoming.on("end", () => {
        const bytes = Buffer.concat(chunks);
        resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, text: bytes.toString("utf8"), bytes });
      });
    });
    outgoing.setTimeout(SILENCE_MS, () => outgoing.destroy(new Error(`nothing came from 127.0.0.1:${port} for "${path}" for ${SILENCE_MS} ms`)));
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

/** The body of an answer as JSON. */
export function json(answer: Answer): unknown {
  return JSON.parse(answer.text);
}
