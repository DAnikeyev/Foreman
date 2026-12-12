// The shape of what a worker reports of its usage (§6.11). The numbers are the worker's, as its report is: nothing
// here asks whether they are true, only whether they have the shape a sum can add. A refusal names the field and what
// it must be, so that the worker reports again.
import { Refusal } from "../core/index.ts";
import type { ReportedUsage } from "./types.ts";

/** The counts of tokens, and which of them every report has. The others are left out by a harness that counts none. */
const TOKENS = ["inputTokens", "cachedTokens", "outputTokens", "reasoningTokens"] as const;
const NEEDED: readonly string[] = ["inputTokens", "outputTokens"];
const FIELDS = ["model", "inputTokens", "cachedTokens", "outputTokens", "reasoningTokens", "costUsd"];
/** The most a model's name may be long: it goes to a row, to a list and onto a card. */
const MODEL_CHARS = 120;
/** The most a cost may be: no attempt costs it, and under it no sum of costs stops being a number a line can print. */
const MOST_COST = 1_000_000_000_000_000;

/** What was given, as a message shows it: a text in quotes, as JSON writes it; anything else as it reads. */
function shown(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function counted(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** What a worker reports of its usage, in the shape the row keeps. Throws Refusal (400) for any other shape. */
export function reportedUsage(value: unknown): ReportedUsage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Refusal(400, "the usage must be a JSON object with model, inputTokens and outputTokens; it may hold cachedTokens, reasoningTokens and costUsd");
  }
  const given = value as Record<string, unknown>;
  for (const field of Object.keys(given)) {
    if (!FIELDS.includes(field)) throw new Refusal(400, `the usage holds ${shown(field)}, which is no field of it: the fields are ${FIELDS.join(", ")}`);
  }
  const model = given.model;
  if (typeof model !== "string" || model.trim() === "" || model.length > MODEL_CHARS) {
    throw new Refusal(400, `the usage needs a model: a text that is not empty and at most ${MODEL_CHARS} characters long (got ${model === undefined ? "nothing" : shown(model)})`);
  }
  const usage: ReportedUsage = { model, inputTokens: 0, outputTokens: 0, cachedTokens: null, reasoningTokens: null, costUsd: null };
  for (const field of TOKENS) {
    const count = given[field];
    if (count === undefined || count === null) {
      // Left out is kept as null, and never as a zero: no sum says a worker reported what it did not.
      if (NEEDED.includes(field)) throw new Refusal(400, `the usage needs ${field}: a whole number, 0 or more`);
      continue;
    }
    if (!counted(count)) throw new Refusal(400, `the usage gives ${field}: a whole number, 0 or more is needed (got ${shown(count)})`);
    usage[field] = count;
  }
  const cost = given.costUsd;
  if (cost !== undefined && cost !== null) {
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0 || cost > MOST_COST) {
      throw new Refusal(400, `the usage gives costUsd: a number from 0 to ${MOST_COST} is needed (got ${shown(cost)})`);
    }
    usage.costUsd = cost;
  }
  return usage;
}
