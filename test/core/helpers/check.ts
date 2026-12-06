// What a refusal looks like to a test: the call throws the error of the contract, with its code. A test
// that checks only that something was thrown passes also when the wrong error comes out.

import assert from "node:assert/strict";
import { ConfigError, ForemanError, Refusal } from "../../../src/core/index.ts";

function checked(error: unknown, code: string, message: string | RegExp | undefined): void {
  assert.ok(error instanceof ForemanError, `a ForemanError, and not ${String(error)}`);
  assert.equal(error.code, code);
  if (typeof message === "string") assert.equal(error.message, message);
  if (message instanceof RegExp) assert.match(error.message, message);
}

/** `text` as a regular expression that matches that text and nothing else: for a message of which the end is checked too. */
export function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Calls `call`, checks that it throws a ForemanError of this code, whose message is or matches `message`. Gives the error. */
export function failure(call: () => unknown, code: string, message?: string | RegExp): ForemanError {
  let caught: unknown;
  assert.throws(call, (error: unknown) => {
    caught = error;
    return true;
  });
  checked(caught, code, message);
  return caught as ForemanError;
}

/** The same for a Refusal, with its HTTP status. */
export function refusal(call: () => unknown, status: 400 | 403 | 404 | 409, message: string | RegExp): Refusal {
  const error = failure(call, "refused", message);
  assert.ok(error instanceof Refusal, `a Refusal, and not ${String(error)}`);
  assert.equal(error.status, status);
  return error;
}

/** The same for a ConfigError: a file or a stored setting is wrong. */
export function configError(call: () => unknown, message: string | RegExp): ConfigError {
  const error = failure(call, "config.invalid", message);
  assert.ok(error instanceof ConfigError, `a ConfigError, and not ${String(error)}`);
  return error;
}

/** The same for a promise: `make` is called, and what it returns must reject. */
export async function rejection(make: () => Promise<unknown>, code: string, message?: string | RegExp): Promise<ForemanError> {
  let caught: unknown;
  await assert.rejects(make, (error: unknown) => {
    caught = error;
    return true;
  });
  checked(caught, code, message);
  return caught as ForemanError;
}
