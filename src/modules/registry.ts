// Not built yet: modules. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.12);
// the builder of the area writes the bodies.

import type { ModuleRegistry, RegistryTargets } from "./types.ts";

export function createModuleRegistry(targets: RegistryTargets): ModuleRegistry {
  throw new Error('not built yet: modules');
}
