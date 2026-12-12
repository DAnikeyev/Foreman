// What the queue is told instead of deciding: its four limits, and the validators of the roles.
//
// The limits live in one section of the ledger (§6.23), so that a setting has one home. A job copies
// the attempts when it is queued; the lease and the backoff are read at each lease and at each
// release, and the batch at each call of a batch (D49, D91), so a change reaches the queue at once
// and leaves the jobs in it as they are.
//
// A validator is code that checks what a job of one role wrote. The kernel knows no role: it looks
// the validator up by the role id a job carries, and a role without one gets the built-in check alone
// (§6.8). Health says which roles those are, from the list the registry gives.
import type { SettingsSection } from "../core/index.ts";
import type { QueueLimits, Validator, ValidatorRegistry } from "./types.ts";

/** §6.2.4, §6.2.5 and §6.2.6, as they are when the settings say nothing. */
export const DEFAULT_QUEUE_LIMITS: QueueLimits = {
  attempts: 3,
  leaseMinutes: 30,
  backoffMinutes: [1, 5, 15, 60],
  batchMax: 4,
};

/** The section "queue" of §6.23. */
export const QUEUE_SETTINGS: SettingsSection = {
  id: "queue",
  title: "Queue",
  fields: [
    {
      key: "attempts",
      label: "Attempts",
      type: "integer",
      min: 1,
      max: 20,
      default: DEFAULT_QUEUE_LIMITS.attempts,
      about: "How many attempts a job has before it fails. A job keeps the value that was in force when it was queued.",
    },
    {
      key: "leaseMinutes",
      label: "Lease (minutes)",
      type: "integer",
      min: 1,
      max: 1440,
      default: DEFAULT_QUEUE_LIMITS.leaseMinutes,
      about: "How long a worker holds a job. Read at each lease. A lease is not renewed: a worker that needs longer reports a failure before it runs out.",
    },
    {
      key: "backoffMinutes",
      label: "Backoff (minutes)",
      type: "integer[]",
      min: 0,
      max: 1440,
      minItems: 1,
      maxItems: 10,
      // A copy: the settings in force hand this list to a caller, and a caller may change what it holds.
      default: [...DEFAULT_QUEUE_LIMITS.backoffMinutes],
      about: "The wait before the next attempt: the n-th number after the n-th failed attempt, and the last number for every attempt after. Read at each release.",
    },
    {
      key: "batchMax",
      label: "Most jobs at a time",
      type: "integer",
      min: 1,
      max: 100,
      default: DEFAULT_QUEUE_LIMITS.batchMax,
      about: "The most jobs one call of tick next --count takes. Read at each call.",
    },
  ],
};

/** The backoff of §6.2.6: the n-th failed attempt waits for the n-th number. */
export function backoffMinutes(limits: QueueLimits, attempts: number): number {
  // A list a caller left empty is no list: the default waits for every attempt.
  const list = limits.backoffMinutes.length > 0 ? limits.backoffMinutes : DEFAULT_QUEUE_LIMITS.backoffMinutes;
  // The last number waits for every attempt past the end of the list.
  return list[Math.min(Math.max(0, Math.trunc(attempts) - 1), list.length - 1)];
}

export function createValidatorRegistry(): ValidatorRegistry {
  const validators = new Map<string, Validator>();
  return {
    set(role, validate) {
      // Refused when it is registered, and not when a worker reports and the kernel finds it.
      if (typeof role !== "string" || role.trim() === "") throw new TypeError("a validator is registered for a role, and no role was given");
      if (typeof validate !== "function") throw new TypeError(`the validator of the role "${role}" is not a function`);
      // Set, and not added: a module may give a role the validator that stands over an earlier one's.
      validators.set(role, validate);
    },
    get: (role) => validators.get(role),
    roles: () => [...validators.keys()],
  };
}
