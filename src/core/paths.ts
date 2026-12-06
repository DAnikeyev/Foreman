// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { CompanyConfig, CompanyPaths } from "./types.ts";

export function companyPaths(root: string, company: CompanyConfig): CompanyPaths {
  throw new Error('not built yet: foundation');
}

/** A path as config and prompts write it: relative, forward slashes, no way up, no dot part, no drive. */
export function isPlainRelative(value: string): boolean {
  throw new Error('not built yet: foundation');
}

/** The absolute path of a file under the root, given relative to it or absolute. Throws Refusal (403) when it leaves the root. */
export function inside(root: string, file: string): string {
  throw new Error('not built yet: foundation');
}

/** A file under the root as text: relative, with forward slashes. Throws Refusal (403) when it is outside. */
export function toRelative(root: string, file: string): string {
  throw new Error('not built yet: foundation');
}

/** Whether two paths name one file: the same text, or the same without case on win32 and darwin. */
export function samePath(a: string, b: string): boolean {
  throw new Error('not built yet: foundation');
}
