// Not built yet: app. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.13): this file holds
// the real `deps` of the command line, which the builder of the area writes here. Until then it is the stub
// that section 7.11 names: no `serve`, no launcher, no extensions.

import type { CliDeps } from "../cli/index.ts";

export const deps: CliDeps = {};
