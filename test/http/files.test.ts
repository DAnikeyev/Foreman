// What the server gives as a file: the page with the token in it, the page's own files, and the reports
// as media, one range at a time (§6.16, §6.17). And the headers of every answer.
import assert from "node:assert/strict";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createHttp } from "../../src/http/index.ts";
import { request } from "../core/helpers/request.ts";
import type { Answer } from "../core/helpers/request.ts";
import { failure, rig } from "./helpers/rig.ts";
import type { Rig } from "./helpers/rig.ts";
import { todo } from "./helpers/rows.ts";
import { stream } from "./helpers/stream.ts";

/** The policy the page, its files and the media carry (§6.17). */
const CSP = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
/** The media text, with characters that take more than one byte: a range counts bytes, not characters. */
const TEXT = "Héllo, wörld!\n";

const web = (name: string): string => readFileSync(new URL(`../../src/web/${name}`, import.meta.url), "utf8");

/** The reports of a test company: a text, a JSON, an image, and files that are not media. */
function reports(r: Rig): void {
  r.world.write("company/reports/writer/notes.md", TEXT);
  r.world.write("company/reports/writer/plan.txt", "A plan in plain text.");
  r.world.write("company/reports/writer/verdict.json", '{"ok":true}');
  writeFileSync(join(r.world.root, "company/reports/writer/pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]));
  r.world.write("company/reports/writer/page.html", "<script>alert(1)</script>");
  r.world.write("company/reports/writer/tool.js", "globalThis.pwned = true;");
  r.world.write("company/reports/writer/program.exe", "not really");
  r.world.write("company/reports/writer/folder.md/inside.txt", "A folder with the name of a report.");
  r.world.write("company/notes.md", "Outside the reports folder.");
}

test("9. every answer has Cache-Control: no-store and X-Content-Type-Options: nosniff; the page, its files and the media also the content security policy of §6.17; no answer has Access-Control-Allow-Origin", async (t) => {
  const r = await rig(t, {
    http: {
      views: {
        usage: (): never => {
          throw new Error("usage cannot be read");
        },
      },
    },
  });
  reports(r);
  const done = todo(r, "Already done");
  r.queue.finishTodo(done.id);
  const answers: [string, Promise<Answer>][] = [
    ["the page", r.get("/")],
    ["a file of the page", r.get("/shell.js")],
    ["a style sheet", r.get("/style.css")],
    ["media", r.get("/media/writer/notes.md")],
    ["media in a range", r.get("/media/writer/notes.md", { Range: "bytes=0-4" })],
    ["media past the end", r.get("/media/writer/notes.md", { Range: "bytes=900-999" })],
    ["a state", r.get("/api/state")],
    ["a health", r.get("/api/health")],
    ["a change", r.post("/api/todos", { title: "A to-do" })],
    ["a 403 of the host", r.get("/api/health", { Host: "example.test" })],
    ["a 403 of the token", r.post("/api/todos", { title: "A to-do" }, null)],
    ["a 404 of a route", r.get("/api/nothing")],
    ["a 404 of a file", r.get("/nope.js")],
    ["a 404 of a media kind", r.get("/media/writer/page.html")],
    ["a 405", request(r.handle.port, "DELETE", "/api/state")],
    ["a 413", r.post("/api/todos", "x".repeat(70 * 1024))],
    ["a 400 of a body", r.post("/api/todos", "{not json")],
    ["a 409", r.post(`/api/jobs/${done.id}/cancel`)],
    ["a 500", r.get("/api/usage")],
  ];
  for (const [what, made] of answers) {
    const answer = await made;
    assert.equal(answer.headers["cache-control"], "no-store", what);
    assert.equal(answer.headers["x-content-type-options"], "nosniff", what);
    assert.equal(answer.headers["referrer-policy"], "no-referrer", what);
    assert.equal(answer.headers["content-security-policy"], CSP, what);
    assert.equal(answer.headers["access-control-allow-origin"], undefined, `${what} allows no other origin`);
    if (answer.status !== 405 && answer.status >= 400) assert.equal(failure(answer).ok, false, `${what} is one JSON object`);
  }
  const types: [string, string][] = [
    ["the page", "text/html; charset=utf-8"],
    ["a file of the page", "text/javascript; charset=utf-8"],
    ["a style sheet", "text/css; charset=utf-8"],
    ["media", "text/plain; charset=utf-8"],
    ["a state", "application/json; charset=utf-8"],
    ["a 404 of a route", "application/json; charset=utf-8"],
  ];
  for (const [what, type] of types) assert.equal((await answers.find(([name]) => name === what)?.[1])?.headers["content-type"], type, what);

  const page = stream(r.handle.port);
  const head = await page.head();
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.equal(head.headers["cache-control"], "no-store");
  assert.equal(head.headers["x-content-type-options"], "nosniff");
  assert.equal(head.headers["access-control-allow-origin"], undefined);
  page.close();
});

test("10. /media/: a file under company/reports with the right type; .. in the path and %2e%2e encoded: 403; a missing file: 404; an extension that is not served: 404; one range: 206 with Content-Range; a range past the end: 416", async (t) => {
  const r = await rig(t);
  reports(r);
  const bytes = Buffer.from(TEXT, "utf8");
  const size = bytes.length;
  assert.ok(size > TEXT.length, "some characters take two bytes");
  const served = await r.get("/media/writer/notes.md");
  assert.equal(served.status, 200);
  assert.equal(served.headers["content-type"], "text/plain; charset=utf-8", "a .md is text, shown and never run");
  assert.equal(served.headers["accept-ranges"], "bytes");
  assert.equal(served.headers["content-length"], String(size));
  assert.ok(served.bytes.equals(bytes));
  for (const [path, type] of [
    ["/media/writer/plan.txt", "text/plain; charset=utf-8"],
    ["/media/writer/verdict.json", "application/json; charset=utf-8"],
    ["/media/writer/pic.png", "image/png"],
  ]) {
    const file = await r.get(path);
    assert.equal(file.status, 200, path);
    assert.equal(file.headers["content-type"], type, path);
  }

  // A way up, as it is written and as it is encoded: the name in the message is the path as it was asked.
  for (const [path, asked] of [
    ["/media/../company/config/company.json", "../company/config/company.json"],
    ["/media/%2e%2e/company/config/company.json", "../company/config/company.json"],
    ["/media/writer/%2e%2e/%2e%2e/company/config/roles.json", "writer/../../company/config/roles.json"],
    ["/media/..%2fcompany%2fconfig%2fcompany.json", "../company/config/company.json"],
    ["/media/%2e%2e%2fcompany%2fconfig%2fcompany.json", "../company/config/company.json"],
    ["/media/notes.md%2f..%2f..%2fcompany%2fconfig%2fcompany.json", "notes.md/../../company/config/company.json"],
    ["/media/%00.md", "\0.md"],
  ]) {
    const refused = await r.get(path);
    assert.equal(refused.status, 403, path);
    assert.deepEqual(failure(refused), { ok: false, error: `"${asked}" is outside the reports folder` });
  }
  // An absolute path is outside too, whatever the system makes of it.
  for (const path of ["/media//etc/passwd", "/media/C:/Windows/win.ini", "/media/%2FC%3A%2FWindows%2Fwin.ini"]) {
    const refused = await r.get(path);
    assert.equal(refused.status, 403, path);
    assert.match(failure(refused).error, /is outside the reports folder$/);
  }
  // A backslash is a way up on Windows, and a character of a name everywhere else: there such a file is only not there.
  const slashed = await r.get("/media/..%5Ccompany%5Cconfig%5Ccompany.json");
  assert.ok(slashed.status === (process.platform === "win32" ? 403 : 404), slashed.text);
  assert.equal(slashed.text.includes("tokenHeader"), false, "nothing outside the reports is ever sent");
  // A file that is under the company and not under the reports is not media, even by its own name.
  const sibling = await r.get("/media/../notes.md");
  assert.equal(sibling.status, 403);

  // A link inside the reports that leads out of them.
  if (link(t, join(r.world.root, "company", "config"), join(r.world.root, "company", "reports", "elsewhere"))) {
    const out = await r.get("/media/elsewhere/company.json");
    assert.equal(out.status, 403, "a link is followed to where it leads, and refused there");
  }

  for (const [path, error] of [
    ["/media/writer/none.md", "no such file: writer/none.md"],
    ["/media/nobody/notes.md", "no such file: nobody/notes.md"],
    ["/media/writer/folder.md", "no such file: writer/folder.md"],
    ["/media/writer", "not a media file"],
    ["/media/", "not a media file"],
    ["/media/writer/page.html", "not a media file"],
    ["/media/writer/tool.js", "not a media file"],
    ["/media/writer/program.exe", "not a media file"],
    ["/media/writer/none.html", "not a media file"],
    ["/media/writer/no-extension", "not a media file"],
  ]) {
    const missing = await r.get(path);
    assert.equal(missing.status, 404, path);
    assert.deepEqual(failure(missing), { ok: false, error });
  }

  // One range, in bytes.
  const ranges: [string, number, string, Buffer][] = [
    ["bytes=0-4", 206, `bytes 0-4/${size}`, bytes.subarray(0, 5)],
    ["bytes=0-0", 206, `bytes 0-0/${size}`, bytes.subarray(0, 1)],
    ["bytes=1-2", 206, `bytes 1-2/${size}`, bytes.subarray(1, 3)],
    ["bytes=5-", 206, `bytes 5-${size - 1}/${size}`, bytes.subarray(5)],
    ["bytes=-3", 206, `bytes ${size - 3}-${size - 1}/${size}`, bytes.subarray(size - 3)],
    [`bytes=${size - 2}-99999`, 206, `bytes ${size - 2}-${size - 1}/${size}`, bytes.subarray(size - 2)],
    // What is not one range is passed over: the whole file is answered.
    ["bytes=0-1,3-4", 200, "", bytes],
    ["bytes=5-2", 200, "", bytes],
    ["bytes=abc", 200, "", bytes],
    ["chars=0-4", 200, "", bytes],
    ["bytes=-", 200, "", bytes],
  ];
  for (const [range, status, content, part] of ranges) {
    const answer = await r.get("/media/writer/notes.md", { Range: range });
    assert.equal(answer.status, status, range);
    assert.equal(answer.headers["content-range"], content === "" ? undefined : content, range);
    assert.equal(answer.headers["content-length"], String(part.length), range);
    assert.ok(answer.bytes.equals(part), `${range}: the bytes asked for`);
  }
  for (const range of ["bytes=100-200", `bytes=${size}-`, "bytes=-0"]) {
    const past = await r.get("/media/writer/notes.md", { Range: range });
    assert.equal(past.status, 416, range);
    assert.equal(past.headers["content-range"], `bytes */${size}`);
    assert.equal(failure(past).error, `the range asks for bytes past the end of the file: it is ${size} bytes`);
  }
  // A range is for the media alone, and the media need no token; a POST to them is no route.
  const json = await r.get("/api/health", { Range: "bytes=0-4" });
  assert.equal(json.status, 200);
  assert.equal(json.text.length > 5, true);
  const posted = await r.post("/media/writer/notes.md", {});
  assert.equal(posted.status, 404);
});

test("11. GET / is 200 and holds the token and the name of the header in its two meta tags; GET /shell.js is 200; a file that is not there is 404", async (t) => {
  const r = await rig(t);
  const page = await r.get("/");
  assert.equal(page.status, 200);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  assert.ok(page.text.includes(`<meta name="foreman-token" content="${r.handle.token}" />`), "the token is in its meta tag");
  assert.ok(page.text.includes('<meta name="foreman-token-header" content="X-Foreman-Token" />'), "and the name of its header in the other");
  assert.equal(page.text.includes("__FOREMAN_"), false, "no mark is left in the page");
  assert.equal(page.text.split(r.handle.token).length, 2, "the token is in the page once");

  const shell = await r.get("/shell.js");
  assert.equal(shell.status, 200);
  assert.equal(shell.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(shell.text, web("shell.js"));
  const style = await r.get("/style.css");
  assert.equal(style.status, 200);
  assert.equal(style.headers["content-type"], "text/css; charset=utf-8");
  assert.equal(style.text, web("style.css"));
  assert.equal((await r.get("/shell.js?v=2")).status, 200, "a query is no part of a path");
  for (const [path, error] of [
    ["/nope.js", "no such file: /nope.js"],
    ["/nope.css", "no such file: /nope.css"],
    ["/index.html", "no route: GET /index.html"],
    ["/shell", "no route: GET /shell"],
    ["/web/shell.js", "no route: GET /web/shell.js"],
    ["/..%2Fpackage.json", "no route: GET /../package.json"],
    ["/%2e%2e/package.json", "no route: GET /../package.json"],
    ["/.%2e/package.json", "no route: GET /../package.json"],
  ]) {
    const missing = await r.get(path);
    assert.equal(missing.status, 404, path);
    assert.deepEqual(failure(missing), { ok: false, error });
  }
  assert.equal((await r.post("/", {})).status, 404, "the page is a GET");
});

test("a token given in the options is the one the page and the handle have, marks of markup and all", async (t) => {
  const token = `a&b"c<d>e'f`;
  const r = await rig(t, { http: { token } });
  assert.equal(r.handle.token, token);
  const page = await r.get("/");
  // In the value of an attribute a `>` and a `'` are themselves; what would end the value or start a mark is written as a mark.
  assert.ok(page.text.includes(`<meta name="foreman-token" content="a&amp;b&quot;c&lt;d>e'f" />`), "the token is written as the value of an attribute, and reads back as it was given");
  assert.equal((await r.post("/api/todos", { title: "A to-do" })).status, 200);
});

test("22. a token given in the options is the one the page and the handle have", async (t) => {
  const r = await rig(t, { http: { token: "a-token-of-the-test" } });
  assert.equal(r.handle.token, "a-token-of-the-test");
  assert.equal((await r.get("/")).text.includes('content="a-token-of-the-test"'), true);
  assert.equal((await r.post("/api/todos", { title: "A to-do" })).status, 200);
  assert.equal((await r.post("/api/todos", { title: "A to-do" }, r.handle.token.toUpperCase())).status, 403);
});

test("the folder of the page's files is the one given: webDir", async (t) => {
  const r = await rig(t);
  r.world.write("company/web/index.html", '<meta name="foreman-token" content="__FOREMAN_TOKEN__" /><meta name="foreman-token-header" content="__FOREMAN_TOKEN_HEADER__" />');
  r.world.write("company/web/one.js", "export const one = 1;");
  const other = await createHttp(r.ctx, r.bare({ webDir: join(r.world.root, "company", "web") }));
  r.owns(() => other.close());
  const page = await request(other.port, "GET", "/");
  assert.equal(page.status, 200);
  assert.equal(page.text, `<meta name="foreman-token" content="${other.token}" /><meta name="foreman-token-header" content="X-Foreman-Token" />`);
  assert.equal((await request(other.port, "GET", "/one.js")).text, "export const one = 1;");
  const missing = await request(other.port, "GET", "/shell.js");
  assert.equal(missing.status, 404, "the page's own files are not found there: only the folder given is read");
});

/** A link at `at` that leads to `target`. False where the system does not let a test make one, which it then says. */
function link(t: TestContext, target: string, at: string): boolean {
  try {
    symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch (error) {
    t.diagnostic(`a link could not be made on this machine (${(error as NodeJS.ErrnoException).code}): the link is not tested here`);
    return false;
  }
}
