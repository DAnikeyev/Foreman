// Not built yet: cli. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.11);
// the builder of the area writes the bodies.

import type { CommandDef } from "./types.ts";

/** Every command of §6.18, as data: what `help` prints and the docs test reads. */
// Not built yet: cli: any read throws, as a function that is not built does.
export const COMMANDS: CommandDef[] = new Proxy([] as CommandDef[], {
  get(): never {
    throw new Error('not built yet: cli');
  },
});
