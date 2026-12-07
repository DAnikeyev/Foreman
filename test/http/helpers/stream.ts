// One open stream, as the page's `EventSource` holds it: what came so far, the head of its answer, and
// whether the server ended it. The server-sent events are read from the text as the page reads them.
import http from "node:http";

export interface Event {
  event: string;
  data: unknown;
}

export interface Page {
  /** Everything the stream wrote so far. */
  text(): string;
  /** The status and the headers of the answer, once its head came. */
  head(): Promise<{ status: number; headers: http.IncomingHttpHeaders }>;
  /** The events that came whole so far, in their order. */
  events(): Event[];
  /** The comment lines that came whole so far. */
  comments(): string[];
  /** Resolves when the server ended the stream, or the socket went. */
  ended(): Promise<void>;
  /** Lets the page go, as a closed tab does. */
  close(): void;
}

/** What came whole: an event ends with an empty line, and one that is still being written is not read yet. */
function whole(text: string): { events: Event[]; comments: string[] } {
  const events: Event[] = [];
  const comments: string[] = [];
  for (const block of text.split("\n\n").slice(0, -1)) {
    let name = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) comments.push(line.slice(1).trim());
      else if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    if (data.length > 0) events.push({ event: name, data: JSON.parse(data.join("\n")) });
  }
  return { events, comments };
}

export function stream(port: number, path = "/api/stream"): Page {
  let text = "";
  let tellHead: (head: { status: number; headers: http.IncomingHttpHeaders }) => void = () => undefined;
  let tellEnded: () => void = () => undefined;
  const head = new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve) => {
    tellHead = resolve;
  });
  const ended = new Promise<void>((resolve) => {
    tellEnded = resolve;
  });
  const outgoing = http.get({ host: "127.0.0.1", port, path, headers: { Accept: "text/event-stream" } });
  outgoing.on("response", (incoming) => {
    incoming.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    incoming.on("end", tellEnded);
    incoming.on("close", tellEnded);
    incoming.on("error", tellEnded);
    tellHead({ status: incoming.statusCode ?? 0, headers: incoming.headers });
  });
  // A stream that is refused ends at once: its end is what a test reads, and its error is not one.
  outgoing.on("error", tellEnded);
  return {
    text: () => text,
    head: () => head,
    events: () => whole(text).events,
    comments: () => whole(text).comments,
    ended: () => ended,
    close: () => outgoing.destroy(),
  };
}
