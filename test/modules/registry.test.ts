// The module registry (§6.15, tests 5 to 10): each list of a module goes to the one registry that
// runs it, an id is one registration's alone, what collides with the kernel's is refused, and a
// module that is refused changes nothing. What a module hands to other registries is in given.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { configError, literal } from "../core/helpers/check.ts";
import * as core from "../../src/core/index.ts";
import type { HealthCheck } from "../../src/health/index.ts";
import { HEALTH_CODES } from "../../src/health/index.ts";
import type { Card, Route, StateSlice } from "../../src/http/index.ts";
import { KERNEL_STATE_KEYS, ROUTES } from "../../src/http/index.ts";
import { createModuleRegistry } from "../../src/modules/index.ts";
import type { Module } from "../../src/modules/index.ts";
import type { PipelineHooks } from "../../src/pipeline/index.ts";
import * as fixture from "./helpers/registry.ts";

const { CARD, CHECK, DRAWER, EVERY, HANDLER, ROUTE, SECTION, SLICE, STEP, TIMER, TRANSPORT, VALIDATE, fresh, handlerOf, named, nothing, route, snapshot, targets } = fixture;

test("5. the registry: a module with every list gives each item to its place", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  registry.register(EVERY);
  // Cards, routes, slices and health checks stay in the registry, in the order they were given.
  assert.deepEqual(registry.cards, [CARD, DRAWER]);
  assert.deepEqual(registry.routes, [ROUTE]);
  assert.deepEqual(registry.slices, [SLICE]);
  assert.deepEqual(registry.healthChecks, [CHECK]);
  assert.deepEqual(registry.list(), [EVERY]);
  // The rest reaches every add of the targets, as it was given; the hooks with the module's id as their owner.
  assert.deepEqual(handed.settings, [SECTION]);
  assert.deepEqual(handed.timers, [TIMER]);
  assert.deepEqual(handed.steps, [STEP]);
  assert.deepEqual(handed.validators, [["writer", VALIDATE]]);
  assert.deepEqual(handed.handlers, [HANDLER]);
  assert.deepEqual(handed.transports, [TRANSPORT]);
  assert.deepEqual(handed.hooks, [["desk", fixture.HOOKS]]);
  // A second module goes after the first, and what it leaves out reaches nobody.
  const kept = { settings: [...handed.settings], timers: [...handed.timers], hooks: [...handed.hooks] };
  registry.register({ id: "shelf", title: "Shelf", cards: [{ ...CARD, id: "two", title: "Two", order: 2 }] });
  assert.deepEqual(named(registry), ["one", "thing", "two"]);
  assert.deepEqual(registry.list().map((one) => one.id), ["desk", "shelf"]);
  assert.deepEqual(handed.settings, kept.settings);
  assert.deepEqual(handed.timers, kept.timers);
  assert.deepEqual(handed.hooks, kept.hooks);
  // What the registry gives is a copy: a caller that takes from what it was given takes nothing from the registry.
  for (const copy of [registry.cards, registry.routes, registry.slices, registry.healthChecks, registry.list()]) (copy as unknown as unknown[]).pop();
  assert.deepEqual(named(registry), ["one", "thing", "two"]);
  assert.deepEqual(registry.routes, [ROUTE]);
  assert.deepEqual(registry.slices, [SLICE]);
  assert.deepEqual(registry.healthChecks, [CHECK]);
  assert.deepEqual(registry.list().map((one) => one.id), ["desk", "shelf"]);
});

test("6. an id twice, an id of the wrong shape, the id kernel: refused with the id in the message", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  configError(() => registry.register({ ...EVERY, id: "Desk" }), /^a module id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "Desk"\)$/);
  configError(() => registry.register({ ...EVERY, id: "2desk" }), /^a module id must match .*\(got "2desk"\)$/);
  configError(() => registry.register({ ...EVERY, id: "" }), /^a module id must match .*\(got ""\)$/);
  configError(() => registry.register({ ...EVERY, id: "kernel" }), /^the module "kernel" is not registered: "kernel" is the name the kernel keeps for its own$/);
  // Not a module, or one without a title.
  configError(() => registry.register(null as unknown as Module), /^a module must be an object with an id and a title \(got null\)$/);
  configError(() => registry.register("desk" as unknown as Module), /^a module must be an object with an id and a title \(got "desk"\)$/);
  configError(() => registry.register({ ...EVERY, title: "  " }), /^the module "desk": title must be a non-empty text \(got "  "\)$/);
  configError(() => registry.register({ ...EVERY, title: 4 as unknown as string }), /^the module "desk": title must be a non-empty text \(got 4\)$/);
  // Nothing of the refused ones was kept: the registry is as it was, and the id is still free.
  assert.deepEqual(snapshot(registry, handed), fresh());
  registry.register(EVERY);
  configError(() => registry.register({ id: "desk", title: "The same desk again" }), /^the module "desk" is registered twice: each module has its own id$/);
  assert.deepEqual(registry.list(), [EVERY]);
  // What a refused second module had that was its own took nobody's name: a third module has it.
  registry.register({ id: "shelf", title: "Shelf", cards: [{ ...CARD, id: "two", order: 2 }] });
  assert.deepEqual(named(registry), ["one", "thing", "two"]);
});

test("6b. a list left out is empty; a list given as something else is not a list, and is refused with nothing kept", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  registry.register({ id: "quiet", title: "Quiet", cards: [], routes: [] });
  assert.equal(registry.cards.length, 0);
  for (const field of ["cards", "routes", "slices", "healthChecks", "settings", "timers", "steps", "validators", "reportHandlers", "transports"] as const) {
    const name = field.toLowerCase();
    configError(
      () => registry.register({ id: `null-${name}`, title: "Nulls", [field]: null } as unknown as Module),
      new RegExp(`^the module "null-${name}": ${field} must be an array, or left out \\(got null\\)$`),
    );
    configError(
      () => registry.register({ id: `one-${name}`, title: "Ones", [field]: CARD } as unknown as Module),
      new RegExp(`^the module "one-${name}": ${field} must be an array, or left out \\(got \\{"slot":"main".*\\}\\)$`),
    );
  }
  configError(() => registry.register({ id: "hooked", title: "Hooked", hooks: null } as unknown as Module), /^the module "hooked": hooks must be an object whose members are runStarted, stageStarted, stageEnded and runEnded \(got null\)$/);
  assert.deepEqual(registry.list().map((one) => one.id), ["quiet"]);
  assert.deepEqual(handed, nothing());
});

test("7. a card id twice, a drawer kind twice, a slice id twice, and every other name: refused, within one module and across two", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  const within: [Partial<Module>, RegExp][] = [
    [{ cards: [CARD, { ...CARD, title: "Another one", order: 2 }] }, /^the module "desk": the card "one" is registered twice$/],
    [{ cards: [DRAWER, { ...DRAWER }] }, /^the module "desk": the drawer of the kind "thing" is registered twice$/],
    [{ routes: [ROUTE, { ...ROUTE }] }, /^the module "desk": the route GET \/api\/desk is registered twice$/],
    [{ slices: [SLICE, { ...SLICE }] }, /^the slice "desk" is registered twice$/],
    [{ healthChecks: [CHECK, { ...CHECK, severity: "info" }] }, /^the module "desk": the health check "desk.empty" is registered twice$/],
    [{ settings: [SECTION, { ...SECTION, title: "Another desk" }] }, /^the module "desk": the settings section "desk" is registered twice$/],
    [{ timers: [TIMER, { ...TIMER, title: "Again" }] }, /^the module "desk": the timer "desk:daily" is registered twice$/],
    [{ steps: [STEP, { ...STEP, title: "Again" }] }, /^the module "desk": the step "desk:publish" is registered twice$/],
    [{ transports: [TRANSPORT, { ...TRANSPORT, title: "Again" }] }, /^the module "desk": the transport "desk-cli" is registered twice$/],
    [{ reportHandlers: [HANDLER, { ...HANDLER, heading: " follow-UPS " }] }, /^the module "desk": a report handler for the heading " follow-UPS " is registered twice$/],
  ];
  for (const [lists, message] of within) configError(() => registry.register({ id: "desk", title: "Desk", ...lists } as Module), message);
  assert.deepEqual(snapshot(registry, handed), fresh());
  registry.register(EVERY);
  const after = snapshot(registry, handed);
  // Another module that takes a name of the first is refused at that name.
  const across: [Partial<Module>, RegExp][] = [
    [{ cards: [{ ...CARD }] }, /^the module "shelf": the card "one" is registered twice$/],
    [{ cards: [{ ...DRAWER }] }, /^the module "shelf": the drawer of the kind "thing" is registered twice$/],
    [{ routes: [{ ...ROUTE, handle: () => undefined }] }, /^the module "shelf": the route GET \/api\/desk is registered twice$/],
    [{ slices: [{ ...SLICE, read: () => 1 }] }, /^the slice "desk" is registered twice$/],
    [{ healthChecks: [{ ...CHECK, severity: "info" }] }, /^the module "shelf": the health check "desk.empty" is registered twice$/],
    [{ settings: [{ ...SECTION, title: "Another desk" }] }, /^the module "shelf": the settings section "desk" is registered twice$/],
    [{ transports: [{ ...TRANSPORT, title: "Again" }] }, /^the module "shelf": the transport "desk-cli" is registered twice$/],
    [{ reportHandlers: [{ ...HANDLER, heading: "FOLLOW-ups" }] }, /^the module "shelf": a report handler for the heading "FOLLOW-ups" is registered twice$/],
  ];
  for (const [lists, message] of across) configError(() => registry.register({ id: "shelf", title: "Shelf", ...lists } as Module), message);
  // A timer and a step are named under their module's id (§6.4.1, §6.3.11): one of another module's names is not even its to give.
  configError(() => registry.register({ id: "shelf", title: "Shelf", timers: [TIMER] }), /^the module "shelf": the timer "desk:daily" is not registered: a module's timer is named "\{module id\}:\{name\}", as "shelf:name"$/);
  configError(() => registry.register({ id: "shelf", title: "Shelf", steps: [STEP] }), /^the module "shelf": the step "desk:publish" is not registered/);
  assert.deepEqual(snapshot(registry, handed), after);
  // A slice is refused under a key of the kernel and under the answer's own field, as the server refuses it (§6.19).
  for (const key of KERNEL_STATE_KEYS) configError(() => registry.register({ id: "shelf", title: "Shelf", slices: [{ id: key, read: () => 1 }] }), new RegExp(`^the slice "${literal(key)}" takes a key of the kernel: the keys ${literal(KERNEL_STATE_KEYS.join(", "))} are the kernel's$`));
  configError(() => registry.register({ id: "shelf", title: "Shelf", slices: [{ id: "ok", read: () => 1 }] }), /^the slice "ok" takes the name of the answer's own field: every answer says whether it is ok, so a slice has another name$/);
});

test("8. a card whose id is not of the right shape: refused; and a card that is neither whole nor of a known slot", () => {
  const { list } = targets();
  const registry = createModuleRegistry(list);
  for (const id of ["Board", "1card", "with space", "", "-dash", "a_b", "a\nb"]) {
    configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, id }] }), new RegExp(`^the module "desk": cards\\[0\\]: a card id must match \\^\\[a-z\\]\\[a-z0-9-\\]\\*\\$ \\(got ${literal(JSON.stringify(id))}\\)$`));
  }
  configError(() => registry.register({ id: "desk", title: "Desk", cards: ["a card" as unknown as Card] }), /^the module "desk": cards\[0\]: a card must be an object whose slot is "main" or "drawer" \(got "a card"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, slot: "side" } as unknown as Card] }), /^the module "desk": cards\[0\]: the slot of a card is "main" or "drawer" \(got "side"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, title: "" }] }), /^the module "desk": cards\[0\]: the card "one" has no title \(got ""\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, order: "1" } as unknown as Card] }), /^the module "desk": cards\[0\]: the card "one": order must be a number, by which the cards are ordered \(got "1"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, order: Number.NaN } as unknown as Card] }), /^the module "desk": cards\[0\]: the card "one": order must be a number, by which the cards are ordered \(got NaN\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...CARD, render: undefined } as unknown as Card] }), /^the module "desk": cards\[0\]: the card "one": render must be a function \(got undefined\)$/);
  // A drawer card says what it draws in a kind that is one word of an address, and has its three functions.
  for (const kind of ["", "two words", "with/slash", "with%percent", "..", ".", "with?query", 'quote"', "<kind>"]) {
    configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...DRAWER, kind }] }), /^the module "desk": cards\[0\]: a drawer card says what it draws, in a kind that is one word of an address, as "job"/);
  }
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...DRAWER, load: "x" } as unknown as Card] }), /^the module "desk": cards\[0\]: the drawer of the kind "thing": load must be a function \(got "x"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...DRAWER, title: "A thing" } as unknown as Card] }), /^the module "desk": cards\[0\]: the drawer of the kind "thing": title must be a function \(got "A thing"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", cards: [{ ...DRAWER, render: null } as unknown as Card] }), /^the module "desk": cards\[0\]: the drawer of the kind "thing": render must be a function \(got null\)$/);
  assert.equal(registry.cards.length, 0);
  // A kind made of two words joined, as a module writes its own, is one word of an address; so is one with a dot.
  registry.register({ id: "desk", title: "Desk", cards: [{ ...DRAWER, kind: "noteDraft" }, { ...DRAWER, kind: "desk.item_1" }] });
  assert.deepEqual(named(registry), ["noteDraft", "desk.item_1"]);
});

test("9. a health check whose code is one of HEALTH_CODES, and a settings section whose id is one of the kernel's: refused", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  // Every code of the table, the three the doctor alone makes with the rest. How many there are is health's to say: here it is only that there are some, or the loop would say nothing.
  assert.ok(HEALTH_CODES.length > 0);
  for (const { code } of HEALTH_CODES) {
    configError(
      () => registry.register({ id: "desk", title: "Desk", healthChecks: [{ ...CHECK, code }] }),
      new RegExp(`^the module "desk": healthChecks\\[0\\]: the health check "${literal(code)}" is a code of the kernel: a module's check has a code of its own, as "\{module id\}.\{what\}"$`),
    );
  }
  for (const id of ["transport", "queue", "worker"]) {
    configError(
      () => registry.register({ id: "desk", title: "Desk", settings: [{ ...SECTION, id }] }),
      new RegExp(`^the module "desk": the settings section "${id}" is one of the kernel's sections \\(transport, queue, worker\\): a module's section has an id of its own$`),
    );
  }
  assert.deepEqual(snapshot(registry, handed), fresh());
  // The kernel's own codes and sections are there from the first: a module's check under one is refused, and its own section twice too.
  registry.register({ id: "desk", title: "Desk", healthChecks: [CHECK], settings: [SECTION] });
  configError(() => registry.register({ id: "shelf", title: "Shelf", healthChecks: [{ ...CHECK, severity: "info" }] }), /^the module "shelf": the health check "desk.empty" is registered twice$/);
  configError(() => registry.register({ id: "shelf", title: "Shelf", settings: [{ ...SECTION, title: "Another desk" }] }), /^the module "shelf": the settings section "desk" is registered twice$/);
});

test("9b. a health check and a slice that are not whole are refused, naming the module", () => {
  const { list } = targets();
  const registry = createModuleRegistry(list);
  configError(() => registry.register({ id: "desk", title: "Desk", healthChecks: [{ ...CHECK, severity: "fatal" } as unknown as HealthCheck] }), /the health check "desk.empty": the severity must be "problem", "warning" or "info" \(got "fatal"\)/);
  configError(() => registry.register({ id: "desk", title: "Desk", healthChecks: [{ ...CHECK, run: "x" } as unknown as HealthCheck] }), /the health check "desk.empty": run must be a function \(got "x"\)/);
  configError(() => registry.register({ id: "desk", title: "Desk", healthChecks: [{ ...CHECK, code: " " }] }), /healthChecks\[0\]: a health check needs a code, that names its findings \(got " "\)/);
  configError(() => registry.register({ id: "desk", title: "Desk", healthChecks: ["a check" as unknown as HealthCheck] }), /healthChecks\[0\]: a health check must be an object with a code, a severity and a run \(got "a check"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", slices: [{ id: "1bad", read: () => 1 }] }), /^the module "desk": slices\[0\]: a slice id must match \^\[a-z\]\[a-z0-9-\]\*\$ \(got "1bad"\)$/);
  configError(() => registry.register({ id: "desk", title: "Desk", slices: [{ id: "desk" } as unknown as StateSlice] }), /the slice "desk": read must be a function \(got undefined\)/);
  configError(() => registry.register({ id: "desk", title: "Desk", slices: ["a slice" as unknown as StateSlice] }), /^the module "desk": slices\[0\]: a slice must be an object with an id and a read \(got "a slice"\)$/);
  assert.equal(registry.slices.length, 0);
  assert.equal(registry.healthChecks.length, 0);
});

test("a module's route: an exact path under /api/ that no kernel route uses, once; the rest is refused", () => {
  const { list } = targets();
  const registry = createModuleRegistry(list);
  // The kernel has POST /api/todos and no GET there: a module may read one (§7.10). A method and a path make one route.
  registry.register({ id: "desk", title: "Desk", routes: [ROUTE, route({ method: "POST" }), { method: "GET", path: "/api/todos", handle: () => [] }, { method: "POST", path: "/api/state", handle: () => undefined }] });
  assert.deepEqual(registry.routes.map((one) => `${one.method} ${one.path}`), ["GET /api/desk", "POST /api/desk", "GET /api/todos", "POST /api/state"]);
  configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [{ ...ROUTE }] }), /^the module "shelf": the route GET \/api\/desk is registered twice$/);
  for (const path of ["/desk", "/media/desk", "/api", "/api/", "/api/desk/", "/api//desk", "/api/../desk", "/api/./desk", "/api/desk/{id}", "/api/desk?of=mine", "/api/desk#top", "/api/caf%C3%A9", "/api/desk\\x", ""]) {
    configError(
      () => registry.register({ id: "shelf", title: "Shelf", routes: [route({ path })] }),
      new RegExp(`^the module "shelf": routes\\[0\\]: the path is not an exact path under /api/, as a request names it: .* \\(got ${literal(JSON.stringify(path))}\\)$`),
    );
  }
  configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [route({ path: undefined as unknown as string })] }), /^the module "shelf": routes\[0\]: the path is not an exact path under \/api\//);
  for (const method of ["PUT", "get", "DELETE"]) {
    configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [route({ method: method as "GET" | "POST" })] }), new RegExp(`^the module "shelf": routes\\[0\\]: method must be "GET" or "POST" \\(got "${method}"\\)$`));
  }
  configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [route({ method: undefined as unknown as "GET" | "POST" })] }), /^the module "shelf": routes\[0\]: method must be "GET" or "POST" \(got undefined\)$/);
  configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [route({ handle: undefined as unknown as Route["handle"] })] }), /^the module "shelf": routes\[0\]: the route GET \/api\/desk: handle must be a function \(got undefined\)$/);
  configError(() => registry.register({ id: "shelf", title: "Shelf", routes: ["a route" as unknown as Route] }), /^the module "shelf": routes\[0\]: a route must be an object with a method, a path and a handle \(got "a route"\)$/);
  // A path a kernel row takes, written in full or by a {name}.
  const taken: [Route["method"], string, string][] = [
    ["GET", "/api/state", "/api/state"],
    ["GET", "/api/jobs/j-1", "/api/jobs/{id}"],
    ["POST", "/api/jobs/j-1/lease", "/api/jobs/{id}/lease"],
    ["POST", "/api/todos", "/api/todos"],
    ["POST", "/api/settings/queue", "/api/settings/{section}"],
    ["GET", "/api/runs/r-1/stages/draft/log", "/api/runs/{id}/stages/{stage}/log"],
    ["GET", "/api/drawer/job/j-1", "/api/drawer/{kind}/{id}"],
    ["POST", "/api/stop", "/api/stop"],
  ];
  for (const [method, path, row] of taken) {
    configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [route({ method, path })] }), new RegExp(`^the module "shelf": routes\\[0\\]: the route ${method} ${literal(path)} is taken by the kernel's ${literal(row)}: a module's route is a path no kernel route uses$`));
  }
  assert.equal(registry.routes.length, 4);
  // Every row of the kernel is under /api/, and a row with a {name} takes every word that stands there, whoever's name it carries.
  assert.ok(ROUTES.length > 30);
  assert.ok(ROUTES.every((row) => row.path.startsWith("/api/")));
  for (const id of ["routine", "role:writer", "desk-daily"]) {
    configError(() => registry.register({ id: "shelf", title: "Shelf", routes: [{ method: "GET", path: `/api/timers/${id}`, handle: () => [] }] }), /^the module "shelf": routes\[0\]: the route GET \/api\/timers\/.* is taken by the kernel's \/api\/timers\/\{id\}: a module's route is a path no kernel route uses$/);
  }
  assert.equal(registry.routes.length, 4);
});

test("10. a module that is refused changes nothing: the registry is as it was, and so is what it handed", () => {
  const { handed, list } = targets();
  const registry = createModuleRegistry(list);
  registry.register(EVERY);
  const before = snapshot(registry, handed);
  // A second module that is right in every list, and would be kept whole.
  const later: Module = {
    id: "shelf",
    title: "Shelf",
    cards: [{ ...CARD, id: "shelf-card", order: 2 }],
    routes: [route({ path: "/api/shelf" })],
    slices: [{ ...SLICE, id: "shelf" }],
    healthChecks: [{ ...CHECK, code: "shelf.empty" }],
    settings: [{ ...SECTION, id: "shelf" }],
    timers: [{ ...TIMER, id: "shelf:daily" }],
    steps: [{ ...STEP, id: "shelf:publish" }],
    validators: [{ role: "writer", validate: VALIDATE }],
    reportHandlers: [handlerOf({ heading: "Shelf" })],
    transports: [{ ...TRANSPORT, id: "shelf-cli" }],
    hooks: { runEnded: () => undefined },
  };
  // The same module with one list wrong, each where the registry reads it: early, in the middle, and at the very end.
  const refused: [Module, RegExp][] = [
    [{ ...later, cards: [{ ...CARD }] }, /^the module "shelf": the card "one" is registered twice$/],
    [{ ...later, routes: [route({ path: "/nowhere" })] }, /^the module "shelf": routes\[0\]: the path is not an exact path under \/api\//],
    [{ ...later, slices: [{ ...SLICE }] }, /^the slice "desk" is registered twice$/],
    [{ ...later, healthChecks: [{ ...CHECK }] }, /^the module "shelf": the health check "desk.empty" is registered twice$/],
    [{ ...later, settings: [{ ...SECTION }] }, /^the module "shelf": the settings section "desk" is registered twice$/],
    [{ ...later, timers: [{ ...TIMER }] }, /^the module "shelf": the timer "desk:daily" is not registered/],
    [{ ...later, steps: [{ ...STEP }] }, /^the module "shelf": the step "desk:publish" is not registered/],
    [{ ...later, reportHandlers: [HANDLER] }, /^the module "shelf": a report handler for the heading "Follow-ups" is registered twice$/],
    [{ ...later, transports: [TRANSPORT] }, /^the module "shelf": the transport "desk-cli" is registered twice$/],
    [{ ...later, hooks: { runEnded: "x" } as unknown as PipelineHooks }, /^the module "shelf": hooks: runEnded must be a function, or left out \(got "x"\)$/],
  ];
  for (const [module, message] of refused) configError(() => registry.register(module), message);
  assert.deepEqual(snapshot(registry, handed), before);
  // The names the refused modules would have taken are free: the module that is right takes them, all of it.
  registry.register(later);
  assert.deepEqual(named(registry), ["one", "thing", "shelf-card"]);
  assert.equal(registry.routes.length, 2);
  assert.equal(registry.slices.length, 2);
  assert.equal(registry.healthChecks.length, 2);
  assert.deepEqual(
    Object.fromEntries(Object.entries(handed).map(([what, given]) => [what, given.length])),
    { settings: 2, timers: 2, steps: 2, validators: 2, handlers: 2, transports: 2, hooks: 2 },
  );
  assert.deepEqual(handed.hooks.map(([owner]) => owner), ["desk", "shelf"]);
  // A target that refuses is the target's word: nothing of the module is kept here, and its error gets out as it is.
  const strict = targets();
  strict.list.addSettings = () => {
    throw new core.ConfigError("a section the target refuses");
  };
  const other = createModuleRegistry(strict.list);
  configError(() => other.register(EVERY), /^a section the target refuses$/);
  assert.deepEqual(snapshot(other, strict.handed), fresh());
});
