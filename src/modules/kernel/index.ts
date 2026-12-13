// The kernel's own modules: its cards come in as modules too, so the page has one way to grow
// (§6.15). They hold no state and write nothing: a card reads the state document the server built,
// and asks the page to POST what the operator clicked. The array is frozen at run time, so that
// nobody adds to it or moves a card by hand; the type stays the one the contract declares.

import type { Module } from "../types.ts";
import { board } from "./board.ts";
import { digest } from "./digest.ts";
import { events } from "./events.ts";
import { health } from "./health.ts";
import { queue } from "./queue.ts";
import { roles } from "./roles.ts";
import { runs } from "./runs.ts";
import { settings } from "./settings.ts";
import { timers } from "./timers.ts";
import { usage } from "./usage.ts";

/** The kernel's own modules, in the order below. */
export const KERNEL_MODULES: Module[] = Object.freeze([health, digest, board, runs, queue, roles, timers, usage, events, settings]) as unknown as Module[];
