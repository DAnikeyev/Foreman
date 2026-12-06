import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { web } from "./helpers/page.ts";

/** The sheet without its comments. */
const sheet: string = readFileSync(join(web, "style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the first rule whose selector list is exactly this one. */
function rule(selector: string): string {
  const found = [...sheet.matchAll(/([^\n{}]+)\{([^}]*)\}/g)].find(([, selectors]) => selectors.trim() === selector);
  assert.ok(found, `no rule for ${selector}`);
  return found[2];
}

/** The body of a rule that names this selector among others and sets the tone. */
function toneOf(selector: string): string {
  const found = [...sheet.matchAll(/([^\n{}]+)\{([^}]*)\}/g)].find(([, list, body]) => list.split(",").some((one) => one.trim() === selector) && body.includes("--tone:"));
  assert.ok(found, `no rule gives ${selector} a tone`);
  return found[2];
}

/** Every `--name: #rrggbb` of a text, by name. */
const colorsOf = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((match) => [match[1], match[2]]));
const DARK_AT = sheet.indexOf("@media (prefers-color-scheme: dark)");
/** The palette of the light scheme, and the dark one over it. */
const light = colorsOf(sheet.slice(0, DARK_AT));
const dark = { ...light, ...colorsOf(sheet.slice(DARK_AT)) };

/** The channels of a color as sRGB decimals. */
const channels = (hex: string): number[] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
/** The luminance of a color, as the contrast of a text is measured. */
function luminance(hex: string): number {
  const [red, green, blue] = channels(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
/** How much a text stands out of its background. */
function contrast(text: string, back: string): number {
  const [hi, lo] = [luminance(text), luminance(back)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}
/** A background tinted with a tenth of a color, as the background of a pill is. */
const tinted = (tone: string, back: string): string =>
  `#${channels(tone).map((value, at) => Math.round((value * 1 + channels(back)[at] * 9) / 10).toString(16).padStart(2, "0")).join("")}`;

test("no url() that is not relative: no font and no image from another origin, nothing imported", () => {
  const urls = [...sheet.matchAll(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi)].map((match) => match[2]);
  for (const url of urls) assert.match(url, /^[\w.-]+$/, `${url} is not a file beside the page`);
  assert.equal(/@import/i.test(sheet), false);
  assert.equal(/\/\/|https?:/i.test(sheet), false);
});

test("the braces balance, and every rule has a selector and a body", () => {
  assert.equal(sheet.split("{").length, sheet.split("}").length);
  assert.equal(sheet.split("(").length, sheet.split(")").length);
  for (const [, body] of sheet.matchAll(/\{([^{}]*)\}/g)) {
    for (const declaration of body.split(";")) {
      if (declaration.trim() !== "") assert.match(declaration, /^\s*[-\w]+:\s*\S/, `not a declaration: ${declaration}`);
    }
  }
});

test("the cards are a grid that gives way on a narrow window", () => {
  assert.match(rule("#cards"), /display:\s*grid/);
  assert.match(rule("#cards"), /grid-template-columns:/);
  const narrow = /@media\s*\(max-width:\s*[\d.]+rem\)\s*\{/.exec(sheet);
  assert.ok(narrow);
  assert.match(sheet.slice(narrow.index), /#cards\s*\{[^}]*grid-template-columns:\s*1fr/);
});

test("the three health statuses and the job statuses have a tone, and each health is a pill of its own color", () => {
  assert.match(toneOf(".ok"), /var\(--green\)/);
  assert.match(toneOf(".warning"), /var\(--amber\)/);
  assert.match(toneOf(".problem"), /var\(--red\)/);
  assert.match(toneOf(".queued"), /var\(--grey\)/);
  assert.match(toneOf(".leased"), /var\(--blue\)/);
  assert.match(toneOf(".open"), /var\(--orange\)/);
  for (const status of ["done", "failed", "cancelled", "parked", "pending", "running", "waiting", "rejected", "skipped", "info"]) {
    assert.match(toneOf(`.${status}`), /--tone:/, status);
  }
  assert.match(rule("#health:not(:empty), .pill"), /color:\s*var\(--tone\)/);
  assert.match(rule("#health:not(:empty), .pill"), /border:\s*1px solid var\(--tone\)/);
  assert.match(rule(".status"), /color:\s*var\(--tone\)/);
});

test("the drawer slides in from the right over the cards, and the toasts are shown over everything", () => {
  assert.match(rule("#drawer"), /position:\s*fixed/);
  assert.match(rule("#drawer"), /animation:\s*drawer-in/);
  assert.match(sheet, /@keyframes\s+drawer-in\s*\{\s*from\s*\{[^}]*translateX\(100%\)/);
  assert.match(rule("#toasts"), /position:\s*fixed/);
  const layer = (selector: string): number => Number(/z-index:\s*(\d+)/.exec(rule(selector))?.[1]);
  assert.ok(layer("#toasts") > layer("#drawer") && layer("#drawer") > layer(".top"));
});

test("a hidden element is never shown, and nothing moves for an operator who wants no motion", () => {
  assert.match(rule("[hidden]"), /display:\s*none\s*!important/);
  const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/.exec(sheet);
  assert.ok(reduced);
  assert.match(sheet.slice(reduced.index), /\{[^@]*animation:\s*none/);
});

test("every text stands out of its background in the light scheme and in the dark one: 4.5 to 1 at the least, in a pill on the page too", () => {
  for (const [scheme, palette] of [["light", light], ["dark", dark]] as const) {
    assert.equal(Object.keys(palette).length, 12, `${scheme}: the palette has a color that is not read`);
    const reads = (what: string, text: string, back: string): void => {
      assert.ok(contrast(text, back) >= 4.5, `${scheme}: ${what} stands out ${contrast(text, back).toFixed(2)} to 1`);
    };
    reads("the text on the page", palette.ink, palette.page);
    reads("the text on a card", palette.ink, palette.card);
    reads("a muted text on a card", palette.muted, palette.card);
    reads("a muted text on the page", palette.muted, palette.page);
    reads("a link on a card", palette.accent, palette.card);
    reads("the text of a primary button", palette.card, palette.accent);
    reads("a danger on a card", palette.red, palette.card);
    reads("a toast", palette.page, palette.ink);
    reads("an error toast", palette.card, palette.red);
    for (const tone of ["green", "blue", "orange", "amber", "red", "grey"]) {
      reads(`${tone} as a status on a card`, palette[tone], palette.card);
      reads(`${tone} as a status on the page`, palette[tone], palette.page);
      reads(`${tone} in a pill on a card`, palette[tone], tinted(palette[tone], palette.card));
      reads(`${tone} in a pill on the page`, palette[tone], tinted(palette[tone], palette.page));
    }
  }
});
