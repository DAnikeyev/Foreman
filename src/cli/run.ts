// Not built yet: cli. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.11);
// the builder of the area writes the bodies.

import type { CliDeps, CliIo } from "./types.ts";

/** Runs one command line. `deps` is null when nothing is wired. Exit code 0 or 1. */
export function runCli(argv: string[], deps: CliDeps | null, io?: CliIo): Promise<number> {
  throw new Error('not built yet: cli');
}
