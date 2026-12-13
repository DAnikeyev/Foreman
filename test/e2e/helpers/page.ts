// What the tests read of the page: a card of the state document, and a column of the board.
import assert from "node:assert/strict";
import type { StateDocument } from "../../../src/index.ts";

/** The ids of the cards of the kernel's ten modules, in the order they render (section 7.12). */
export const KERNEL_CARDS: readonly string[] = ["health", "digest", "board", "runs", "queue", "roles", "timers", "usage", "events", "settings"];

/** The HTML of one card of the state document, as the page shows it. */
export function cardOf(state: StateDocument, id: string): string {
  const card = state.cards.find((one) => one.id === id);
  assert.ok(card !== undefined, `the state has the card ${id}: it has ${state.cards.map((one) => one.id).join(", ")}`);
  return card.html;
}

/** One column of the board, by its title: from its heading to the heading of the next column or of the form after them. */
export function columnOf(board: string, title: string): string {
  const at = board.indexOf(`<h3>${title} `);
  assert.ok(at !== -1, `the board has the column ${title}`);
  const rest = board.slice(at);
  const end = rest.indexOf("<h3>", 1);
  return end === -1 ? rest : rest.slice(0, end);
}

/** How many jobs a column of the board says it holds. */
export function counted(column: string): number {
  const match = /<span class="muted">\((\d+)\)<\/span>/.exec(column);
  assert.ok(match !== null, `the column counts its jobs: ${column.slice(0, 80)}`);
  return Number(match[1]);
}

/** The titles of the jobs a column lists, in their order. */
export function titlesOf(column: string): string[] {
  return [...column.matchAll(/<div class="title">([\s\S]*?)<\/div>/g)].map((match) => String(match[1]));
}
