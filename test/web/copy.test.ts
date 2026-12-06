import assert from "node:assert/strict";
import { test } from "node:test";
import { Page } from "./helpers/page.ts";

const TEXT = "Do the thing, then report.";
const LINE = `<button data-copy-text="${TEXT}">Copy</button>`;
const NOT_COPIED = "Not copied: the text is selected, copy it by hand";

/** A page that started with one card on it. */
async function opened(html: string, options: Parameters<typeof Page.open>[0] = {}): Promise<Page> {
  const page = await Page.open(options);
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [{ id: "one", title: "One", order: 1, html }] };
  await page.start();
  return page;
}
const handCopy = (page: Page) => page.document.querySelector("textarea.hand-copy");

test("17: a click on [data-copy-text] copies its text through the clipboard it was given and sends nothing", async () => {
  const page = await opened(LINE, { clipboard: "ok" });
  await page.click(page.inCard("one", "[data-copy-text]"));
  assert.deepEqual(page.copied, [TEXT]);
  assert.equal(page.calls.length, 1);
  // A copy that succeeded shows no toast of its own, and puts nothing on the page.
  assert.deepEqual([page.toasts(), handCopy(page)], [[], null]);
});

/** What a copy by hand leaves on the page: a readonly area that holds the text and has it selected. */
function selectedByHand(page: Page, text: string): void {
  const area = handCopy(page);
  assert.ok(area);
  assert.deepEqual([area.tagName, area.getAttribute("readonly"), area.value], ["TEXTAREA", "", text]);
  assert.equal(page.document.activeElement, area);
  assert.deepEqual([area.selectionStart, area.selectionEnd], [0, text.length]);
}

test("18: with no clipboard, a click on [data-copy-text] selects the text in a textarea readonly, says it was not copied, and sends nothing", async () => {
  const page = await opened(LINE);
  await page.click(page.inCard("one", "[data-copy-text]"));
  selectedByHand(page, TEXT);
  assert.deepEqual([page.toasts(), page.toastLines()[0].className, page.calls.length], [[NOT_COPIED], "toast error", 1]);
  assert.deepEqual(page.copied, []);
  // The area stays while nothing is clicked, and goes at the next click anywhere.
  await page.advance(60_000);
  assert.ok(handCopy(page));
  await page.click(page.byId("company"));
  assert.equal(handCopy(page), null);
  assert.equal(page.calls.length, 1);
});

test("18: with a clipboard whose writeText refuses, the same; and with a clipboard that cannot write", async () => {
  for (const clipboard of ["refuses", "mute"] as const) {
    const page = await opened(LINE, { clipboard });
    await page.click(page.inCard("one", "[data-copy-text]"));
    selectedByHand(page, TEXT);
    assert.deepEqual([page.toasts(), page.copied, page.calls.length], [[NOT_COPIED], [], 1]);
  }
});

test("a copy asked by data-copy-path goes the same way when the clipboard refuses, and the card's toast is still shown", async () => {
  const page = await opened('<button data-post="/api/jobs/next" data-copy-path="job.prompt" data-toast="The prompt is on the page.">Take a job</button>', {
    clipboard: "refuses",
  });
  page.answers["POST /api/jobs/next"] = { body: { ok: true, job: { prompt: TEXT } } };
  await page.click(page.inCard("one", "[data-post]"));
  selectedByHand(page, TEXT);
  assert.deepEqual(page.asked("POST").map((one) => one.path), ["/api/jobs/next"]);
  assert.deepEqual(page.toasts(), [NOT_COPIED, "The prompt is on the page."]);
  // A new copy makes one area anew, and the next click anywhere takes it away.
  await page.click(page.inCard("one", "[data-post]"));
  assert.equal(page.document.querySelectorAll("textarea.hand-copy").length, 1);
  await page.click(page.byId("company"));
  assert.equal(handCopy(page), null);
});

test("a toast goes away after five seconds, and not before", async () => {
  const page = await opened(LINE);
  await page.click(page.inCard("one", "[data-copy-text]"));
  assert.deepEqual(page.waits, [5000]);
  await page.advance(4999);
  assert.equal(page.toastLines().length, 1);
  await page.advance(1);
  assert.equal(page.toastLines().length, 0);
});

test("a text with markup in it is copied as the text it is, and never put on the page as markup", async () => {
  const page = await opened('<button data-copy-text="&lt;b&gt;bold&lt;/b&gt; &amp; more">Copy</button>', { clipboard: "ok" });
  await page.click(page.inCard("one", "[data-copy-text]"));
  assert.deepEqual(page.copied, ["<b>bold</b> & more"]);
  assert.equal(page.byId("cards").querySelector("b"), null);
  assert.equal(page.document.writes.length, 1);
});
