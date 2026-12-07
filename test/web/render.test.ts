// What the page makes of a state document: the cards as sections, the header, and no markup but the html the server rendered.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Page } from "./helpers/page.ts";

/** A card of a state document as the server sends it. */
function card(id: string, order: number, html = `<p>${id}</p>`, title = id.toUpperCase()): object {
  return { id, title, order, html };
}

/** Every html the page was given, in order. */
const writes = (page: Page): string[] => page.document.writes.map((one) => one.html);
const shown = (page: Page): (string | null)[] => page.byId("cards").children.map((one) => one.getAttribute("data-card"));

test("4: render with no cards leaves #cards empty, and writes nothing to the page", async () => {
  const page = await Page.open();
  page.shell.render({ company: { name: "A Works" }, health: { status: "ok" }, cards: [] });
  assert.deepEqual(page.byId("cards").childNodes, []);
  page.shell.render({});
  assert.deepEqual(page.byId("cards").childNodes, []);
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [] };
  await page.start();
  assert.deepEqual(page.byId("cards").childNodes, []);
  assert.deepEqual(writes(page), []);
});

test("5: three cards make three sections in the order of `order`, whatever the order of the list, each with its html", async () => {
  const page = await Page.open();
  const html = "<p>one <b>bold</b></p>";
  page.shell.render({ cards: [card("third", 30), card("first", 10, html, "The first"), card("second", 20)] });
  const [first, second, third] = page.byId("cards").children;
  assert.deepEqual([first, second, third].map((one) => one.tagName), ["SECTION", "SECTION", "SECTION"]);
  assert.deepEqual(shown(page), ["first", "second", "third"]);
  for (const section of [first, second, third]) {
    assert.equal(section.className, "card");
    assert.equal(section.children[0].tagName, "H2");
    assert.equal(section.children[1].className, "card-body");
  }
  assert.deepEqual([first, second, third].map((one) => one.children[0].textContent), ["The first", "SECOND", "THIRD"]);
  assert.deepEqual(page.document.writes.map((one) => [one.element, one.html]), [
    [first.children[1], html],
    [second.children[1], "<p>second</p>"],
    [third.children[1], "<p>third</p>"],
  ]);
});

test("5: cards of the same order follow their id; and what the server sends at the start is rendered the same way", async () => {
  const page = await Page.open();
  page.shell.render({ cards: [card("b", 1), card("c", 0), card("a", 1)] });
  assert.deepEqual(shown(page), ["c", "a", "b"]);
  page.state = { company: { name: "A Works" }, health: { status: "ok" }, cards: [card("b", 1), card("a", 1)] };
  await page.start();
  assert.deepEqual(shown(page), ["a", "b"]);
  assert.equal(page.byId("company").textContent, "A Works");
  assert.deepEqual(page.asked("GET", "/api/state"), [{ path: "/api/state", method: "GET", headers: { Accept: "application/json" }, body: null }]);
});

test("6: a second render reuses the sections, replaces the html of a card that changed, removes a card that is gone, and keeps the scroll", async () => {
  const page = await Page.open();
  const list = (lines: string): string => `<div class="scroll"><p>a</p>${lines}</div>`;
  const before = list("<p>b</p><p>c</p>");
  const after = list("<p>b</p><p>c</p><p>d</p>");
  page.shell.render({ cards: [card("one", 1, before), card("two", 2), card("three", 3)] });
  const [one, two, three] = page.byId("cards").children;
  const box = one.querySelector(".scroll");
  assert.ok(box);
  box.scrollTop = 120;
  const bodyOfOne = one.children[1];
  page.shell.render({ cards: [card("one", 1, after), card("three", 3, "<p>three</p>", "Changed"), card("four", 4)] });
  assert.deepEqual(shown(page), ["one", "three", "four"]);
  const [same, kept, fresh] = page.byId("cards").children;
  assert.equal(same, one);
  assert.equal(kept, three);
  assert.equal(two.parentNode, null);
  assert.equal(page.card("two"), null);
  assert.deepEqual(page.document.writes.filter((one) => one.element === bodyOfOne).map((one) => one.html), [before, after]);
  assert.equal(kept.children[0].textContent, "Changed");
  assert.equal(page.rewrites(kept.children[1]), 1);
  assert.equal(page.rewrites(fresh.children[1]), 1);
  // The box was made anew with the card, and its place in it came back.
  const again = one.querySelector(".scroll");
  assert.ok(again);
  assert.notEqual(again, box);
  assert.equal(again.scrollTop, 120);
});

test("6: when the order of the cards changes the sections are moved, and none is made anew", async () => {
  const page = await Page.open();
  page.shell.render({ cards: [card("one", 1), card("two", 2), card("three", 3)] });
  const [one, two, three] = page.byId("cards").children;
  page.shell.render({ cards: [card("three", 1), card("one", 2), card("two", 3)] });
  assert.deepEqual(page.byId("cards").children, [three, one, two]);
  assert.equal(page.document.writes.length, 3);
});

test("6: a box keeps its scroll by its place, though a box of another class before it is gone", async () => {
  const page = await Page.open();
  const box = '<div class="scroll"><p>a</p><p>b</p><p>c</p></div>';
  page.shell.render({ cards: [card("one", 1, `<div class="head"></div>${box}`)] });
  const scrolled = page.inCard("one", ".scroll");
  scrolled.scrollTop = 90;
  page.shell.render({ cards: [card("one", 1, box)] });
  assert.equal(page.inCard("one", ".scroll").scrollTop, 90);
});

test("a card whose html did not change is left alone: what was scrolled and what was opened in it stay", async () => {
  const page = await Page.open();
  const html = '<details><summary>More</summary><div class="scroll"><p>a</p><p>b</p></div></details>';
  page.shell.render({ cards: [card("one", 1, html), card("two", 2)] });
  const details = page.inCard("one", "details");
  const box = page.inCard("one", ".scroll");
  details.setAttribute("open", "");
  box.scrollTop = 40;
  page.shell.render({ cards: [card("one", 1, html), card("two", 2, "<p>two</p>")] });
  assert.equal(page.inCard("one", "details"), details);
  assert.equal(page.inCard("one", ".scroll"), box);
  assert.equal(details.hasAttribute("open"), true);
  assert.equal(box.scrollTop, 40);
  assert.equal(page.rewrites(page.body("one")), 1);
});

test("7: #health has the class of the status and says it; #company has the name", async () => {
  const page = await Page.open();
  page.shell.render({ company: { name: "A Works" }, health: { status: "warning" } });
  assert.equal(page.byId("health").className, "warning");
  assert.equal(page.byId("health").textContent, "warning");
  assert.equal(page.byId("company").textContent, "A Works");
  page.shell.render({ company: { name: "B Works" }, health: { status: "ok" } });
  assert.equal(page.byId("health").className, "ok");
  assert.equal(page.byId("company").textContent, "B Works");
  // A status that has no class of its own is said with none; no health is nothing.
  page.shell.render({ company: { name: "B Works" }, health: { status: "paused" } });
  assert.deepEqual([page.byId("health").className, page.byId("health").textContent], ["", "paused"]);
  page.shell.render({});
  assert.deepEqual([page.byId("health").className, page.byId("health").textContent, page.byId("company").textContent], ["", "", ""]);
});

test("16: a state whose health is a problem colors the pill as a problem", async () => {
  const page = await Page.open();
  page.state = { company: { name: "A Works" }, health: { status: "problem", detail: "two roles have no charter" }, cards: [] };
  await page.start();
  const pill = page.byId("health");
  assert.equal(pill.textContent, "problem");
  assert.ok(["ok", "warning", "problem"].includes(pill.className));
  assert.equal(pill.className, "problem");
});

test("the only markup the page writes is what the server rendered: a name, a status, a title and an error go in as text", async () => {
  const page = await Page.open();
  const html = '<button data-post="/api/thing">Go</button>';
  const name = '<img src=x onerror="alert(1)">';
  const status = "<b onclick=\"x()\">problem</b>";
  const error = "<script>alert(1)</script>";
  page.state = { company: { name }, health: { status }, cards: [card("one", 1, html, "<i>one</i>")] };
  page.answers["POST /api/thing"] = { body: { ok: false, error } };
  await page.start();
  assert.deepEqual(writes(page), [html]);
  const company = page.byId("company");
  assert.deepEqual([company.textContent, company.children.length], [name, 0]);
  assert.deepEqual([page.byId("health").textContent, page.byId("health").className], [status, ""]);
  const [section] = page.byId("cards").children;
  assert.equal(section.children[0].textContent, "<i>one</i>");
  assert.equal(page.byId("cards").querySelector("script, img, b, i"), null);
  await page.click(page.inCard("one", "[data-post]"));
  assert.deepEqual(writes(page), [html]);
  assert.deepEqual(page.toasts(), [error]);
  assert.equal(page.toastLines()[0].children.length, 0);
  // Outside the skeleton's own script, nothing the server or an error named became an element.
  for (const id of ["company", "health", "cards", "drawer", "toasts"]) assert.equal(page.byId(id).querySelector("script, img, b, i"), null, id);
});
