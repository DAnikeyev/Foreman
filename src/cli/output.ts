// What every command ends with: one line of JSON on stdout, and nothing else there (§6.18). A program
// reads that one line; a person in a terminal reads the last one. Whatever goes wrong is said in the
// same shape, so that nobody has to look anywhere else to know what happened and what to give.
import type { CliIo } from "./types.ts";

/** A line as a command gives it to `runCli`: `ok` first, then what the command says. Only `runCli` prints. */
export type Line = { ok: boolean; [field: string]: unknown };

/** Where a command writes when nobody gives it a place: stdout for the one line, stderr for diagnostics. */
export function processIo(): CliIo {
  return {
    out: (text) => void process.stdout.write(`${text}\n`),
    err: (text) => void process.stderr.write(`${text}\n`),
  };
}

/** A value as it goes out: one line of JSON. The line break is `out`'s. A text that holds a line break is escaped, so the line stays one. */
export function printed(value: unknown): string {
  return JSON.stringify(value);
}

/** The error line of §6.18. `more` is what a command adds beside its message, as `start` adds its log. */
export function errorLine(command: string, message: string, more?: Record<string, unknown>): Line {
  const { ok: _ok, command: _command, error: _error, ...rest } = more ?? {};
  return { ok: false, command, error: message, ...rest };
}

/** What an error says in a line: its message, or the error itself when it is no Error. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The word a program knows an error by. A refusal, a wrong file and a ledger that cannot be opened carry one. */
export function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
