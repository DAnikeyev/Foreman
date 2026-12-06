// The timers (§6.4.6): what the operator reads of the schedules and changes of them. Each change is
// the timers' own transaction and writes its event; whether a spec is one is the timers' to say, with
// a message that names the field and what to give.
//
// The timers the command line knows are the kernel's: the routine and one a role. They are registered
// here as a server registers them at its start (run.ts), which makes the row of one that is not there
// yet and leaves the spec and the switch of one that is. A timer a module registered can be changed
// from here once its row is there; its action runs in a server, which has the module.
import { Refusal } from "../core/index.ts";
import type { TimerRow, TimerSpec } from "../timers/index.ts";
import { noMore, word } from "./args.ts";
import type { Arguments } from "./args.ts";
import type { Handler, Scope } from "./run.ts";

/** How many ids the refusal of an unknown timer names before it says how many more there are: the shape the timers area gives it. */
const MOST_LISTED = 20;
const EXAMPLE = '{ "kind": "daily", "time": "09:00" }';

/** `{id}` as the only word of the command line. */
function idOf(args: Arguments): string {
  noMore(args, 1);
  return word(args, 0);
}

/** The timer `{id}` names, or the refusal that lists what there is (§6.4.6). */
function timerOf(scope: Scope, id: string): TimerRow {
  const timer = scope.timers.get(id);
  if (timer !== undefined) return timer;
  const ids = scope.timers.list().map((one) => one.id).sort();
  const kept = ids.slice(0, MOST_LISTED).join(", ");
  const list = ids.length === 0 ? "none" : ids.length <= MOST_LISTED ? kept : `${kept}, and ${ids.length - MOST_LISTED} more`;
  throw new Refusal(404, `no timer ${id}: the timers are ${list}`);
}

/** The spec as JSON. The cast says what the caller is asked for; what was given is checked where a spec is read. */
function specOf(text: string, usage: string): TimerSpec {
  try {
    return JSON.parse(text) as TimerSpec;
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new Refusal(400, `the spec is not JSON (${said}): give it as JSON, for example '${EXAMPLE}'. ${usage}`);
  }
}

export const timerCommands: Readonly<Record<string, Handler>> = {
  "timer list": (scope, args) => {
    noMore(args, 0);
    return { ok: true, timers: scope.timers.list() };
  },

  "timer show": (scope, args) => ({ ok: true, timer: timerOf(scope, idOf(args)) }),

  // The words after the id are the spec: a shell that lost the quotes around it splits the JSON into words.
  "timer set": (scope, args) => {
    const id = word(args, 0);
    const text = args.words.slice(1).join(" ");
    if (text.trim() === "") throw new Refusal(400, `{spec} is needed: ${args.usage}`);
    return { ok: true, timer: scope.timers.set(id, { spec: specOf(text, args.usage) }) };
  },

  "timer on": (scope, args) => ({ ok: true, timer: scope.timers.set(idOf(args), { enabled: true }) }),

  "timer off": (scope, args) => ({ ok: true, timer: scope.timers.set(idOf(args), { enabled: false }) }),

  "timer fire": (scope, args) => ({ ok: true, firing: scope.timers.runNow(idOf(args)) }),
};
