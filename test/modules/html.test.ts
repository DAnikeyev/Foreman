// The `html` tag and what a card builds its HTML with (§7.12, tests 1 to 4): every interpolation is
// text, markup is put as it is only when the card's own code said so, and a URL that is not one of
// this page never reaches an attribute.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Html } from "../../src/http/index.ts";
import { escapeHtml, html, pathUrl, raw } from "../../src/modules/index.ts";

/** What a card's HTML is once read: a string primitive. */
const read = (markup: Html): string => String(markup);

test("1. html escapes <, >, &, \" and ' in a string; a number is written; null and undefined give nothing; an array joins", () => {
  assert.equal(read(html`<p>${'a <b> & "c" \'d\' > e'}</p>`), "<p>a &lt;b&gt; &amp; &quot;c&quot; &#39;d&#39; &gt; e</p>");
  assert.equal(read(html`${42}`), "42");
  assert.equal(read(html`${-1.5}`), "-1.5");
  assert.equal(read(html`${true} ${false}`), "true false");
  assert.equal(read(html`a${null}${undefined}b`), "ab");
  // A list joins its items with nothing between: the list of a card is made of its own elements.
  assert.equal(read(html`<ul>${["<li>a</li>", ""]}</ul>`), "<ul>&lt;li&gt;a&lt;/li&gt;</ul>");
  assert.equal(read(html`${[1, [2, "<"], null, 3]}`), "12&lt;3");
  // Interpolations next to one another, and a tag with none.
  assert.equal(read(html`<a href="x">${"q's"}</a>`), `<a href="x">q&#39;s</a>`);
  assert.equal(read(html`<hr />`), "<hr />");
  // What comes out reads as its text wherever a string is read.
  assert.equal(`${html`<b>x</b>`}`, "<b>x</b>");
  assert.equal([html`a`, html`b`].join("-"), "a-b");
  assert.equal(JSON.stringify({ html: html`<i></i>` }), '{"html":"<i></i>"}');
});

test("2. an Html value inside html is put as it is; raw makes one", () => {
  const inner = html`<b>${"<i>"}</b>`;
  assert.equal(read(inner), "<b>&lt;i&gt;</b>");
  assert.equal(read(html`<p>${inner}</p>`), "<p><b>&lt;i&gt;</b></p>");
  assert.equal(read(html`<p>${raw("<hr />")}</p>`), "<p><hr /></p>");
  assert.equal(read(raw("<hr />")), "<hr />");
  // What the tag made is markup already: raw gives it back as it is.
  assert.equal(read(raw(String(html`<i>x</i>`))), "<i>x</i>");
  // And it is put as it is by escapeHtml too: the one rule of the tag, in one function.
  assert.equal(escapeHtml(html`<i>${"<"}</i>`), "<i>&lt;</i>");
  // A list of markup joins as markup.
  assert.equal(read(html`<ul>${[html`<li>a</li>`, html`<li>${"<b>"}</li>`]}</ul>`), "<ul><li>a</li><li>&lt;b&gt;</li></ul>");
  // A string that was only told to be Html carries no mark: it is escaped, as any text is.
  assert.equal(read(html`<p>${"<hr />" as unknown as Html}</p>`), "<p>&lt;hr /&gt;</p>");
  // The mark is not a table of trusted texts: a text equal to markup that was trusted a moment ago is still escaped.
  assert.ok(read(raw("<b>Done</b>")) === "<b>Done</b>");
  assert.equal(read(html`<p>${"<b>Done</b>"}</p>`), "<p>&lt;b&gt;Done&lt;/b&gt;</p>");
});

test("3. escapeHtml of an object gives its JSON, escaped; of anything else what String makes of it", () => {
  // The JSON of a quote holds the backslash JSON gives it.
  assert.equal(escapeHtml({ a: "<x>", b: [1, 'q"'] }), '{&quot;a&quot;:&quot;&lt;x&gt;&quot;,&quot;b&quot;:[1,&quot;q\\&quot;&quot;]}');
  assert.equal(escapeHtml(new Date(0)), "&quot;1970-01-01T00:00:00.000Z&quot;");
  assert.equal(escapeHtml(["a", 1, null]), "a1");
  assert.equal(escapeHtml("plain"), "plain");
  assert.equal(escapeHtml(7), "7");
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
  // What JSON cannot hold is not an error of the page: the value is said as its text.
  assert.equal(escapeHtml(() => 1), "() =&gt; 1");
  const ring: Record<string, unknown> = {};
  ring.self = ring;
  assert.equal(escapeHtml(ring), "[object Object]");
  assert.equal(escapeHtml({ n: 1n }), "[object Object]");
  assert.equal(escapeHtml(Symbol("s")), "Symbol(s)");
});

test("4. pathUrl: /api/state passes; javascript:…, //host/x, http://…, a path with a quote and a path with a blank give #", () => {
  assert.equal(read(pathUrl("/api/state")), "/api/state");
  assert.equal(read(pathUrl("/")), "/");
  assert.equal(read(pathUrl("/media/researcher/2026-01-15-j-1.md")), "/media/researcher/2026-01-15-j-1.md");
  const refused = [
    "javascript:alert(1)",
    "//host/x",
    "///host/x",
    "http://elsewhere.test/x",
    "https://elsewhere.test",
    "/api/a'b",
    '/api/a"b',
    "/api/a`b",
    "/api/a b",
    "/api/a\tb",
    "/api/a\nb",
    "/api/a\x00b",
    "/api/a[b]",
    "/api/a<b>",
    "/api/a\\b",
    "/\\host/x",
    "api/state",
    "",
  ];
  for (const path of refused) assert.equal(read(pathUrl(path)), "#", JSON.stringify(path));
  // A value that is not a string is no path.
  assert.equal(read(pathUrl(undefined as unknown as string)), "#");
  // The URL it makes is markup the card can put in an attribute as it is.
  assert.equal(read(html`<a href="${pathUrl("/api/state")}">state</a>`), '<a href="/api/state">state</a>');
  assert.equal(read(html`<a href="${pathUrl("javascript:alert(1)")}">x</a>`), '<a href="#">x</a>');
});
