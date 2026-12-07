// A child process that is not one: what `runCommand` needs of a child it started, for a test that
// gives a fake spawn. It is stopped through its handle, and nothing of the machine is reached.
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";

export interface FakeChild {
  /** What the fake spawn gives back. */
  process: ChildProcess;
  /** What its handle was told at each stop. */
  readonly kills: string[];
  /** Writes to its output, as a child does. */
  out(chunk: string | Buffer): void;
  /** Writes to its error output. */
  err(chunk: string | Buffer): void;
  /** Ends, as a child does that ran to its end. */
  close(code: number | null): void;
  /** Says it could not be started. */
  fail(message: string): void;
}

export function fakeChild(): FakeChild {
  const out = new EventEmitter();
  const err = new EventEmitter();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const kills: string[] = [];
  const handle = {
    stdout: out,
    stderr: err,
    kill: (signal?: number | string): boolean => {
      kills.push(String(signal));
      // A child that is stopped ends: `close` follows.
      setImmediate(() => handle.close(null));
      return true;
    },
    once: (event: string, listener: (...args: unknown[]) => void): unknown => {
      listeners.set(event, listener);
      return handle;
    },
    close: (code: number | null): void => {
      listeners.get("close")?.(code);
    },
  };
  return {
    process: handle as unknown as ChildProcess,
    kills,
    out: (chunk) => out.emit("data", chunk),
    err: (chunk) => err.emit("data", chunk),
    close: (code) => handle.close(code),
    fail: (message) => listeners.get("error")?.(new Error(message)),
  };
}
