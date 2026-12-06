// What stays in a card that the server redraws: what was typed and not sent, the focus, the caret, the
// scroll, and the click of a press that began before the redraw.
import assert from "node:assert/strict";
import type { FakeElement } from "./helpers/fake-element.ts";
import { test } from "node:test";
import { Page } from "./helpers/page.ts";

/** A card of a state document as the server sends it. */
function card(id: string, order: number, html = `<p>${id}</p>`, title = id.toUpperCase()): object {
  return { id, title, order, html };
}

test("a redraw keeps what the operator typed and did not send, the focus and the caret", async () => {
  const page = await Page.open();
  const form = '<form data-post="/api/tasks"><input name="title" value=""><textarea name="task"></textarea><button>Queue</button></form>';
  page.shell.render({ cards: [card("new", 1, form)] });
  const title = page.inCard("new", "input");
  const task = page.inCard("new", "textarea");
  const queue = page.inCard("new", "button");
  title.value = "A draft";
  task.value = "Lines of it";
  task.setSelectionRange(2, 5);
  queue.focus();
  page.shell.render({ cards: [card("new", 1, "<p>Added by the server</p>" + form)] });
  assert.notEqual(page.inCard("new", "input"), title);
  assert.equal(page.inCard("new", "input").value, "A draft");
  assert.equal(page.inCard("new", "textarea").value, "Lines of it");
  assert.equal(page.document.activeElement, page.inCard("new", "button"));
  // A field keeps its caret.
  page.inCard("new", "textarea").focus();
  page.inCard("new", "textarea").setSelectionRange(1, 3);
  page.shell.render({ cards: [card("new", 1, form + "<p>Added after</p>")] });
  assert.equal(page.document.activeElement, page.inCard("new", "textarea"));
  assert.deepEqual([page.document.activeElement?.selectionStart, page.document.activeElement?.selectionEnd], [1, 3]);
  // A button that nobody named is found again by what it says.
  page.inCard("new", "button").focus();
  page.shell.render({ cards: [card("new", 1, form)] });
  assert.equal(page.document.activeElement, page.inCard("new", "button"));
  assert.deepEqual(page.document.activeElement?.focusOptions, { preventScroll: true });
  assert.equal(page.asked("POST").length, 0);
});

/** A card with a paragraph and a button to press. */
const pressable = (text: string): object => card("one", 1, `<p>${text}</p><button data-post="/api/thing" data-body="{}">Go</button>`);

test("a block is not rewritten under a press, or the click would fall between two elements: what came for it is written after the click", async () => {
  const page = await Page.open();
  page.shell.render({ cards: [pressable("One"), card("two", 2, "<p>two</p>")] });
  const button = page.inCard("one", "button");
  page.document.dispatch("pointerdown", button);
  page.shell.render({ cards: [pressable("Two"), card("two", 2, "<p>changed</p>")] });
  // The pressed card is as it was, its element the same; the other card followed the state.
  assert.equal(page.inCard("one", "button"), button);
  assert.equal(page.rewrites(page.body("one")), 1);
  assert.equal(page.body("two")?.textContent, "changed");
  page.state = { cards: [pressable("Three"), card("two", 2, "<p>changed</p>")] };
  page.shell.render(page.state);
  // The pointer goes up and the click follows at once: it reaches the button the pointer went down on.
  page.document.dispatch("pointerup", button);
  await page.click(button);
  assert.equal(page.asked("POST").length, 1);
  assert.equal(page.rewrites(page.body("one")), 2);
  // What was held back was the latest that came, and nothing is written twice.
  await page.advance(0);
  assert.equal(page.rewrites(page.body("one")), 2);
  assert.equal(page.body("one")?.textContent, "ThreeGo");
});

test("a press that ends, is cancelled, or never ends holds nothing for ever; a press outside every card holds nothing back", async () => {
  const page = await Page.open();
  const show = (text: string): void => page.shell.render({ cards: [pressable(text), card("two", 2, "<p>two</p>")] });
  show("One");
  const button = page.inCard("one", "button");
  page.document.dispatch("pointerdown", button);
  show("Two");
  page.document.dispatch("pointercancel", button);
  await page.advance(0);
  assert.equal(page.body("one")?.textContent, "TwoGo");
  // The pointer goes down again and never comes up: the next press, wherever, lets go of the first.
  page.document.dispatch("pointerdown", page.inCard("one", "button"));
  show("Three");
  assert.equal(page.body("one")?.textContent, "TwoGo");
  page.document.dispatch("pointerdown", page.byId("company"));
  await page.advance(0);
  assert.equal(page.body("one")?.textContent, "ThreeGo");
  show("Four");
  assert.equal(page.body("one")?.textContent, "FourGo");
  assert.deepEqual(page.asked("POST"), []);
});

test("what was typed is not kept for a field the new card no longer has, and is let go of once the form is sent", async () => {
  const page = await Page.open();
  const withNote = '<form data-post="/api/tasks"><input name="title" value=""><input name="note" value=""></form>';
  const withoutNote = '<form data-post="/api/tasks"><input name="title" value=""></form>';
  page.shell.render({ cards: [card("new", 1, withNote)] });
  page.inCard("new", "input[name=note]").value = "gone";
  page.inCard("new", "input[name=title]").value = "Kept";
  page.shell.render({ cards: [card("new", 1, withoutNote)] });
  assert.equal(page.inCard("new", "input").value, "Kept");
  assert.equal(page.body("new")?.querySelector("[name=note]"), null);
  page.state = { cards: [card("new", 1, withoutNote)] };
  await page.submit(page.inCard("new", "form"));
  assert.deepEqual(page.asked("POST").map((one) => [one.path, one.body]), [["/api/tasks", JSON.stringify({ title: "Kept" })]]);
  assert.equal(page.inCard("new", "input").value, "");
});

test("the forms of one card are told apart one by one, by what they post and by their id: a draft and the focus stay in the form they were in", async () => {
  const page = await Page.open();
  // Two forms post the same: what tells one from the other is its rank among those that post the same.
  const forms = (note: string): string =>
    `${note}<form data-post="/api/tasks"><input name="title" value=""></form>`.repeat(2) + '<form id="later"><input name="title" value=""></form><form><input name="title" value=""></form>';
  const typed = ["one", "two", "three", "four"];
  const inputs = (): FakeElement[] => page.body("many")?.querySelectorAll("input[name=title]") ?? [];
  page.shell.render({ cards: [card("many", 1, forms(""))] });
  inputs().forEach((input, at) => (input.value = typed[at]));
  inputs()[2].focus();
  page.shell.render({ cards: [card("many", 1, forms("<p>Added by the server</p>"))] });
  assert.deepEqual(inputs().map((one) => one.value), typed);
  assert.equal(page.document.activeElement, inputs()[2]);
  // A form of another kind comes before them: what tells each one holds, and their drafts with it.
  page.shell.render({ cards: [card("many", 1, '<form data-post="/api/other"><input name="other" value=""></form>' + forms(""))] });
  assert.deepEqual(inputs().map((one) => one.value), typed);
  assert.equal(page.document.activeElement, inputs()[2]);
  assert.deepEqual(page.asked("POST"), []);
});

test("of two buttons that nobody named, the focus comes back to the one it left, told by what it says", async () => {
  const page = await Page.open();
  const form = (note: string): string => `${note}<form data-post="/api/tasks"><input name="title" value=""><button>Queue</button><button>Queue and run</button></form>`;
  const buttons = (): FakeElement[] => page.body("new")?.querySelectorAll("button") ?? [];
  page.shell.render({ cards: [card("new", 1, form(""))] });
  buttons()[1].focus();
  page.shell.render({ cards: [card("new", 1, form("<p>Added by the server</p>"))] });
  assert.equal(page.document.activeElement, buttons()[1]);
  assert.equal(page.document.activeElement?.textContent, "Queue and run");
  assert.deepEqual(page.asked("POST"), []);
});

test("what the server changed in a field nobody touched is shown as it came, and what the operator changed stays over what the server sends", async () => {
  const page = await Page.open();
  const options = (chosen: string): string => ["a", "b"].map((one) => `<option value="${one}"${one === chosen ? " selected" : ""}>${one.toUpperCase()}</option>`).join("");
  // `how` always comes with `a` chosen: the server does not change it.
  const form = (title: string, auto: string, who: string): string =>
    `<form data-post="/api/tasks"><input name="title" value="${title}"><input type="checkbox" name="tick"><input type="checkbox" name="auto"${auto}>` +
    `<select name="who">${options(who)}</select><select name="how">${options("a")}</select></form>`;
  const field = (selector: string): FakeElement => page.inCard("new", selector);
  const shownNow = (): unknown[] => [field("input[name=title]").value, field("input[name=tick]").checked, field("input[name=auto]").checked, field("select[name=who]").value, field("select[name=how]").value];
  page.shell.render({ cards: [card("new", 1, form("Old", "", "a"))] });
  field("input[name=title]").value = "Typed";
  field("input[name=tick]").checked = true;
  field("select[name=how]").value = "b";
  // The server sends new values for a text, a checkbox and a select; the ones the operator changed are kept.
  page.shell.render({ cards: [card("new", 1, form("New", " checked", "b"))] });
  assert.deepEqual(shownNow(), ["Typed", true, true, "b", "b"]);
  // The server sends the old values again, for the fields nobody touched.
  page.shell.render({ cards: [card("new", 1, form("Older", "", "a"))] });
  assert.deepEqual(shownNow(), ["Typed", true, false, "a", "b"]);
  // Once the form is sent, it is let go of, and the next card shows what the server sends.
  page.state = { cards: [card("new", 1, form("Sent", "", "a"))] };
  await page.submit(page.inCard("new", "form"));
  // A checkbox that is off is sent as false, and a single select as the one it chose.
  assert.deepEqual(page.asked("POST").map((one) => [one.path, one.body]), [["/api/tasks", JSON.stringify({ title: "Typed", tick: true, auto: false, who: "a", how: "b" })]]);
  assert.deepEqual(shownNow(), ["Sent", false, false, "a", "a"]);
});

test("a field is found again as itself: a checkbox over a hidden text of its name, a checkbox among a group of its name, and a radio among its group", async () => {
  const page = await Page.open();
  const form = (note: string): string =>
    `${note}<form data-post="/api/tasks"><input type="hidden" name="notify" value="off"><input type="checkbox" name="notify" value="on">` +
    '<input type="checkbox" name="tag" value="a"><input type="checkbox" name="tag" value="b"><input type="radio" name="pace" value="slow" checked><input type="radio" name="pace" value="fast"></form>';
  const field = (selector: string): FakeElement => page.inCard("new", selector);
  const chosen = (): unknown[] => [
    field("input[type=hidden]").value,
    field("input[type=checkbox][name=notify]").checked,
    field("input[name=tag]").checked,
    field("input[value=b]").checked,
    field("input[value=slow]").checked,
    field("input[value=fast]").checked,
  ];
  page.shell.render({ cards: [card("new", 1, form(""))] });
  field("input[type=checkbox][name=notify]").checked = true;
  field("input[value=b]").checked = true;
  field("input[value=fast]").checked = true;
  page.shell.render({ cards: [card("new", 1, form("<p>Added by the server</p>"))] });
  assert.deepEqual(chosen(), ["off", true, false, true, false, true]);
  assert.deepEqual(page.asked("POST"), []);
});

test("two fields of one name are two fields when their kind or their type differs: a text stays out of a checkbox of its name and out of a textarea of its name", async () => {
  const page = await Page.open();
  const form = '<form data-post="/api/tasks"><input type="checkbox" name="same" value="x"><input name="same" value=""><textarea name="also"></textarea><input name="also" value=""></form>';
  const fields = (): FakeElement[] => [...page.inCard("new", "form").elements];
  page.shell.render({ cards: [card("new", 1, form)] });
  fields()[1].value = "first";
  fields()[2].value = "second";
  fields()[3].value = "third";
  page.shell.render({ cards: [card("new", 1, `<p>Added by the server</p>${form}`)] });
  assert.deepEqual(
    fields().map((one) => one.value),
    ["x", "first", "second", "third"],
  );
});

test("the focus comes back to an element outside every form: by what it posts, or by its id", async () => {
  const page = await Page.open();
  const html = (note: string): string => `${note}<button data-post="/api/thing" data-body="{}">Retry</button><button id="later" type="button">Later</button>`;
  page.shell.render({ cards: [card("one", 1, html(""))] });
  page.inCard("one", "button[data-post]").focus();
  page.shell.render({ cards: [card("one", 1, html("<p>Added by the server</p>"))] });
  assert.equal(page.document.activeElement, page.inCard("one", "button[data-post]"));
  page.inCard("one", "button[id=later]").focus();
  page.shell.render({ cards: [card("one", 1, html(""))] });
  assert.equal(page.document.activeElement, page.inCard("one", "button[id=later]"));
  assert.deepEqual(page.asked("POST"), []);
});
