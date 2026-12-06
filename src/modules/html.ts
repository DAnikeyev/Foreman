// Not built yet: modules. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.12);
// the builder of the area writes the bodies.

import type { Html } from "../http/index.ts";

/** The escaping tag: every interpolation becomes text. An `Html` value passes as it is. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  throw new Error('not built yet: modules');
}

/** Marks markup as HTML. For the markup of a card, never for text a model wrote. */
export function raw(value: string): Html {
  throw new Error('not built yet: modules');
}

export function escapeHtml(value: unknown): string {
  throw new Error('not built yet: modules');
}

/** A URL for `href` and `src`: a path that begins with one slash and has no quote, no bracket and no blank; anything else gives `#`. */
export function pathUrl(path: string): Html {
  throw new Error('not built yet: modules');
}
