// A module may make a list when the registry asks for it, as a getter does. The list that was found
// right is then the one that is kept, and nothing is asked of the module a second time: were a
// second asking kept, what it gave would reach the page unread (§6.15).

import assert from "node:assert/strict";
import { test } from "node:test";
import { createModuleRegistry } from "../../src/modules/index.ts";
import type { Module } from "../../src/modules/index.ts";
import * as fixture from "./helpers/registry.ts";

const { EVERY, targets } = fixture;

/** A copy of what a fixture holds, a list or an object, one level at a time; a function stays the one it is. */
function copy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copy);
  return typeof value === "object" && value !== null ? { ...value } : value;
}

test("a module is read once: each of its lists is asked for one time, and what is kept and handed is what was given then", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  const asked: Record<string, number> = {};
  const given: Record<string, unknown> = {};
  const lazy: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(EVERY)) {
    if (field === "id" || field === "title") lazy[field] = value;
    else {
      // Each asking makes the list anew, as a module built around its lists does.
      Object.defineProperty(lazy, field, {
        enumerable: true,
        get: () => {
          asked[field] = (asked[field] ?? 0) + 1;
          given[field] = copy(value);
          return given[field];
        },
      });
    }
  }
  registry.register(lazy as unknown as Module);

  // Eleven lists, eleven askings.
  assert.deepEqual(asked, {
    cards: 1,
    routes: 1,
    slices: 1,
    healthChecks: 1,
    settings: 1,
    timers: 1,
    steps: 1,
    validators: 1,
    reportHandlers: 1,
    transports: 1,
    hooks: 1,
  });

  const of = (field: string): unknown[] => given[field] as unknown[];
  /** Whether what was kept is the list as it was given: each item the very object, not a copy made by a second asking. */
  const same = (kept: readonly unknown[], field: string): boolean => kept.length === of(field).length && kept.every((one, at) => one === of(field)[at]);
  // Kept in the registry.
  for (const [kept, field] of [
    [registry.cards, "cards"],
    [registry.routes, "routes"],
    [registry.slices, "slices"],
    [registry.healthChecks, "healthChecks"],
  ] as const) {
    assert.ok(same(kept, field), `${field} are the ones the module gave`);
  }
  // Handed to the registries of the other areas.
  for (const [kept, field] of [
    [handed.settings, "settings"],
    [handed.timers, "timers"],
    [handed.steps, "steps"],
    [handed.handlers, "reportHandlers"],
    [handed.transports, "transports"],
  ] as const) {
    assert.ok(same(kept, field), `${field} are the ones the module gave`);
  }
  const validator = (of("validators")[0] ?? {}) as { validate?: unknown };
  assert.ok(validator.validate !== undefined && handed.validators[0]?.[1] === validator.validate);
  assert.ok(handed.hooks[0]?.[0] === "desk" && handed.hooks[0]?.[1] === given.hooks);
  assert.equal(registry.list()[0], lazy);
});
