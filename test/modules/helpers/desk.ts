// The company module of the tests, as a company writes one (§6.15): the default export of a file of
// the company folder, a function that takes what it is given and uses that alone, with no import of
// the kernel at run time. It registers a little of everything a module may, so that a test sees the
// page grow by each of them when the module is loaded at the wiring.

import type { Module, ModuleApi } from "../../../src/modules/index.ts";
import type { Ctx, SettingsSection } from "../../../src/core/index.ts";

/** A text with everything markup is made of: what the module writes as any model's text. */
export const ROUGH = `<script>alert("desk")</script> & 'rough'`;

/** The same text as markup shows it once the tag escaped it. */
export const ROUGH_ESCAPED = ROUGH.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** What the module knows on its own: the things of the desk. */
interface Thing {
  id: string;
  name: string;
}

const THINGS: readonly Thing[] = [
  { id: "t-1", name: `A thing ${ROUGH}` },
  { id: "t-2", name: "Another thing" },
];

/** Every type of field a section has (§6.23), with what each starts as. */
export const DESK_SECTION: SettingsSection = {
  id: "desk",
  title: "Desk",
  fields: [
    { key: "places", label: "Places", type: "string[]", default: ["shelf", "table"], about: "Where the desk looks." },
    { key: "on", label: "On", type: "boolean", default: true },
    { key: "tone", label: "Tone", type: "number", default: 0.5, min: 0, max: 1 },
    { key: "sizes", label: "Sizes", type: "integer[]", default: [1, 2], min: 0, max: 10 },
    { key: "way", label: "Way", type: "string", default: "slow", options: ["slow", "fast"] },
    { key: "count", label: "Count", type: "integer", default: 3, min: 1, max: 9 },
  ],
};

/** The notes of the desk: what the module reads from the log with a read it was given, oldest first. */
function notes(foreman: ModuleApi, ctx: Ctx): { id: number; text: string }[] {
  return foreman.query(ctx.ledger, "SELECT id, message FROM events WHERE kind = ? ORDER BY id", ["desk.note"]).map((row) => ({
    id: Number(row.id),
    text: String(row.message),
  }));
}

/** The module, made from what it is given: what the composition root asks of the default export of a company's file (§6.15). */
export function makeDesk(foreman: ModuleApi): Module {
  const { html, pathUrl } = foreman;
  const opener = (id: string, label: string): ReturnType<ModuleApi["html"]> =>
    html`<button type="button" class="small" data-drawer="${pathUrl(`/api/drawer/thing/${id}`)}">${label}</button>`;
  return {
    id: "desk",
    title: "Desk",
    cards: [
      {
        slot: "main",
        id: "desk",
        title: "Desk",
        // After the kernel's cards: a company's own come last, where the operator looks for what is theirs.
        order: 95,
        render: ({ state, slices }) =>
          html`<section data-card="desk"><h3>Desk</h3>
    <p>${state.company.name}: ${THINGS.length} things and ${(slices.desk as { notes: number }).notes} notes.</p>
    <ul>${THINGS.map((one) => html`<li>${one.name} ${opener(one.id, "Open")}</li>`)}</ul>
    <form data-post="/api/desk/note"><input type="text" name="text" required /><button type="submit">Note it</button></form>
  </section>`,
      },
      {
        slot: "drawer",
        kind: "thing",
        load: (_ctx: Ctx, id: string) => THINGS.find((one) => one.id === id),
        title: (item) => `Thing ${(item as Thing).name}`,
        render: ({ item }) => html`<p>${(item as Thing).name}</p>`,
      },
    ],
    routes: [
      {
        method: "GET",
        path: "/api/desk",
        handle: ({ ctx }) => ({ desk: { things: THINGS.map((one) => one.id), notes: notes(foreman, ctx) } }),
      },
      {
        method: "POST",
        path: "/api/desk/note",
        handle: ({ ctx, body }) => {
          const text = typeof body.text === "string" ? body.text.trim() : "";
          if (text === "") throw new foreman.Refusal(400, "POST /api/desk/note: text is needed");
          // A module writes no row by hand: its event is the ledger's own way of noting (D66).
          const id = foreman.addEvent(ctx.ledger, { at: foreman.now(ctx), kind: "desk.note", message: text });
          return { noted: text, id };
        },
      },
    ],
    slices: [{ id: "desk", read: ({ ctx }) => ({ notes: notes(foreman, ctx).length }) }],
    healthChecks: [
      {
        code: "desk.no-notes",
        severity: "info",
        run: (ctx) => (notes(foreman, ctx).length === 0 ? [{ message: "The desk has no note yet.", fix: "Write one on the page." }] : []),
      },
    ],
    settings: [DESK_SECTION],
    timers: [{ id: "desk:daily", title: "Desk daily", spec: { kind: "daily", time: "10:30" }, fire: () => ({ note: "The desk looked" }) }],
  };
}
