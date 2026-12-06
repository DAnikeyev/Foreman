// What the live stream of a server of a test said (§6.17): the stream is asked as a page asks it, and
// kept open while the test reads what came. It is closed before the server is, for a stream is a
// connection the server would otherwise wait for.

import { request } from "node:http";
import { until } from "../../core/helpers/world.ts";

export interface Stream {
  /** Everything that came so far. */
  text(): string;
  /** How many `change` events came. */
  changes(): number;
  /** Waits until `hello` came. */
  hello(): Promise<void>;
  /** Waits until at least `count` changes came; throws after `ms` (5000 unless given). */
  until(count: number, ms?: number): Promise<void>;
  /** Ends the stream. A second call does nothing. */
  close(): void;
}

export function openStream(port: number): Stream {
  let text = "";
  let closed = false;
  const outgoing = request({ host: "127.0.0.1", port, method: "GET", path: "/api/stream", headers: { Accept: "text/event-stream" } });
  // A stream that nobody reads ends a test by its silence, not by a hang.
  outgoing.setTimeout(30_000, () => outgoing.destroy(new Error(`the stream on 127.0.0.1:${port} said nothing for 30 s`)));
  // The request goes out at once: a stream is asked, and then only read.
  outgoing.end();
  const started = new Promise<void>((resolve, reject) => {
    outgoing.on("response", (incoming) => {
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => {
        text += chunk;
      });
      incoming.on("end", () => {
        closed = true;
      });
      incoming.on("error", () => undefined);
      resolve();
    });
    outgoing.on("error", (error) => {
      if (!closed) reject(error);
    });
  });
  const changes = (): number => (text.match(/^event: change$/gm) ?? []).length;
  return {
    text: () => text,
    changes,
    hello: async () => {
      await started;
      await until(() => text.includes("event: hello"), "the stream to say hello");
    },
    until: (count, ms) => until(() => changes() >= count, `${count} change(s) on the stream`, ms),
    close: () => {
      if (closed) return;
      closed = true;
      outgoing.destroy();
    },
  };
}
