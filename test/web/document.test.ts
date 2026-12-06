import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { elementsOf, parseHtml, type ParsedElement } from "./helpers/html.ts";
import { skeleton, web } from "./helpers/page.ts";

const all = elementsOf(parseHtml(skeleton));
const named = (tag: string, attrs: Record<string, string>): ParsedElement[] =>
  all.filter((one) => one.name === tag && Object.entries(attrs).every(([name, value]) => one.attrs[name] === value));
const only = (tag: string, attrs: Record<string, string>): ParsedElement => {
  const found = named(tag, attrs);
  assert.equal(found.length, 1, `${tag} ${JSON.stringify(attrs)} is there ${found.length} times`);
  return found[0];
};
/** What stands under the element with an id: its own id, or its tag. */
function under(id: string): string[] {
  const descend = (node: ParsedElement): string[] =>
    node.children.flatMap((child) => (child.kind === "element" ? [child.attrs.id ?? child.name, ...descend(child)] : []));
  const top = all.find((element) => element.name === id || element.attrs.id === id) ?? assert.fail(`no #${id}`);
  return descend(top);
}

test("each placeholder is there once, in the meta tag the server fills", () => {
  assert.equal(skeleton.split("__FOREMAN_TOKEN__").length - 1, 1);
  assert.equal(skeleton.split("__FOREMAN_TOKEN_HEADER__").length - 1, 1);
  assert.deepEqual(only("meta", { name: "foreman-token" }).attrs, { name: "foreman-token", content: "__FOREMAN_TOKEN__" });
  assert.deepEqual(only("meta", { name: "foreman-token-header" }).attrs, { name: "foreman-token-header", content: "__FOREMAN_TOKEN_HEADER__" });
  assert.equal(all.filter((element) => element.name === "meta").length, 4);
});

test("one script, a module that comes from a file beside the page; one style sheet, from beside it too", () => {
  const script = only("script", { type: "module", src: "shell.js" });
  assert.equal(all.filter((element) => element.name === "script").length, 1);
  assert.deepEqual(script.children, []);
  assert.deepEqual(only("link", { rel: "stylesheet", href: "style.css" }).attrs, { rel: "stylesheet", href: "style.css" });
  assert.ok(existsSync(join(web, "shell.js")) && existsSync(join(web, "style.css")));
});

test("no inline script, no style element, no event attribute, no style attribute, nothing from another origin", () => {
  assert.equal(all.filter((element) => element.name === "style").length, 0);
  const attributes = all.flatMap((element) => Object.keys(element.attrs));
  assert.equal(attributes.filter((name) => /^on/i.test(name) || name === "style").length, 0);
  // Everything the page loads is a file beside it: one name, no scheme, no slash of another host.
  for (const element of all) {
    for (const name of ["src", "href", "action", "poster", "data"]) {
      const value = element.attrs[name];
      if (value !== undefined) assert.match(value, /^[\w.-]+$/, `${element.name} ${name}="${value}" is not a file beside the page`);
    }
  }
  assert.equal(skeleton.includes("//"), false);
  assert.equal(/javascript:/i.test(skeleton), false);
});

test("the header names the company, the health and the connection; the cards, the drawer and the toasts are each there once", () => {
  assert.deepEqual(
    all.filter((element) => element.attrs.id !== undefined).map((element) => [element.attrs.id, element.name]),
    [
      ["company", "span"],
      ["health", "span"],
      ["connection", "span"],
      ["cards", "main"],
      ["drawer", "aside"],
      ["drawer-close", "button"],
      ["drawer-title", "div"],
      ["drawer-body", "div"],
      ["toasts", "div"],
    ],
  );
  assert.deepEqual(under("header"), ["company", "health", "connection"]);
});

test("the cards start empty; the drawer starts hidden, with its close button, its title and its body; the page says it is not live", () => {
  assert.deepEqual(only("main", { id: "cards" }).children, []);
  assert.deepEqual(under("drawer"), ["drawer-close", "drawer-title", "drawer-body"]);
  assert.deepEqual(only("aside", { id: "drawer" }).attrs, { id: "drawer", hidden: "" });
  assert.deepEqual(only("button", { id: "drawer-close" }).attrs, { id: "drawer-close", type: "button", "data-close": "" });
  assert.deepEqual(only("span", { id: "connection" }).attrs, { id: "connection", class: "reconnecting" });
  assert.equal(only("html", { lang: "en" }).name, "html");
});
