// The company's modules, from the files company.json names (§6.15, §7.13). A module is company code:
// it is loaded here, in the composition root, and nowhere else. The file is resolved under the root
// first, so a path that leaves the company folder is refused before anything in it can run; then it
// is imported, and what its default export gives is registered, one file at a time and in the order
// of the file.
//
// What goes wrong stops the opening with the path of the file before it: an error of an import names
// a line of a file, and the operator should not have to guess which module it is.

import { pathToFileURL } from "node:url";
import { ConfigError, inside, isRecord } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { moduleApi } from "../modules/index.ts";
import type { Module, ModuleRegistry } from "../modules/index.ts";

/** A value as a message shows it: the JSON of it, so that a text is seen to be a text. */
function shown(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** What a default export gave, as modules: one, or an array of them. Refuses everything else, saying what was given. */
function modulesOf(made: unknown): Module[] {
  if (typeof made === "object" && made !== null && typeof (made as { then?: unknown }).then === "function") {
    throw new TypeError("its default export gave a promise: it returns a module or an array of them, and waits for nothing");
  }
  const list: unknown[] = Array.isArray(made) ? made : [made];
  if (list.some((one) => !isRecord(one))) throw new TypeError(`its default export gave ${shown(made)}, and not a module or an array of them`);
  return list as Module[];
}

/** Imports one module file and registers what it gives. Throws what is wrong with the file. */
async function registerFile(ctx: Ctx, registry: ModuleRegistry, path: string): Promise<void> {
  // A plain relative path is the company file's own rule (§6.5.3); this one is judged by where the disk says it leads.
  const file = inside(ctx.root, path);
  const imported: unknown = await import(pathToFileURL(file).href);
  const loader = isRecord(imported) ? imported.default : undefined;
  if (typeof loader !== "function") {
    throw new TypeError("its default export is not a function: a company module exports (foreman) => Module | Module[]");
  }
  for (const module of modulesOf(loader(moduleApi()))) registry.register(module);
}

/**
 * Registers the company's modules, in the order of `company.modules`: each file is imported, called
 * with a `ModuleApi` of its own, and what it gives is registered before the next is loaded (§6.15).
 * Throws ConfigError for a file that leaves the root, that cannot be imported, whose default export is
 * not a function, and for a module that is refused. Each message begins with the path of the file
 * under `company/modules/`, as company.json names it: relative to the root, as every message about a
 * file of the company begins (§6.5.2).
 */
export async function registerCompanyModules(ctx: Ctx, registry: ModuleRegistry): Promise<void> {
  for (const path of ctx.company.modules) {
    try {
      await registerFile(ctx, registry, path);
    } catch (error) {
      const refused = new ConfigError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      // What the module itself threw is kept under the refusal, for whoever reads a trace.
      refused.cause = error;
      throw refused;
    }
  }
}
