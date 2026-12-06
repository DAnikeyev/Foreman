// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

import type { CommandValues, CompanyConfig } from "./types.ts";

/** The JSON of a file as an object; `{}` when the file is not there. Throws ConfigError when it is not JSON. `where` is the path as a message shows it. */
export function readJsonFile(file: string, where: string): unknown {
  throw new Error('not built yet: foundation');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  throw new Error('not built yet: foundation');
}

/** Reads company.json over the defaults of §6.5.3. Throws ConfigError. */
export function loadCompany(root: string): CompanyConfig {
  throw new Error('not built yet: foundation');
}

/** Fills the placeholders of a command template. Throws ConfigError for a placeholder with no value. */
export function fillCommand(template: string, values: CommandValues, where: string): string {
  throw new Error('not built yet: foundation');
}

// Not built yet: foundation. `NAME` is the doc's own value: the test of the scaffold and the smoke read it. `VERSION`
// is read from the package's package.json by the builder of the area, and the stub carries none of it.
/** The name of the package. */
export const NAME: "foreman" = "foreman";
/** The version of the package: the `version` of its own package.json, the file two folders above this module (`src/core` in a checkout, `dist/core` once built), read once when the module is loaded. "unknown" when the file is not there or has no version. */
export const VERSION: string = "";
