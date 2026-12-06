// Not built yet: example. The signature is the contract's (docs/ARCHITECTURE.md, sections 6.15 and 6.22):
// the default export of a company module. The builder of the area writes the module, and with it the rest
// of the layout of section 6.22: the config files, the charters, the README and the .gitignore.
import type { Module, ModuleApi } from "@danikeyev/foreman";

/** The default export of a company module. */
export default function desk(foreman: ModuleApi): Module | Module[] {
  throw new Error('not built yet: example');
}
