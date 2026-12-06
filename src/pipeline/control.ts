// What a step works under (§6.3.6, §6.3.11): the control of its stage, which measures the limit of
// the stage's own work and throws when the stage must stop; the tail of the stage's log (§6.3.7); and
// a child process started without a shell and without a window, and stopped by its handle.
//
// The code of a step is a module's, and nothing makes it short or obedient: so every wait it makes
// goes through the control, every child it starts is registered there, and the engine looks at the
// limit at every look besides, for a step that does not ask often enough.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { tx } from "../core/index.ts";
import type { Ctx } from "../core/index.ts";
import { changeStage, stageById } from "./rows.ts";
import type { RunCommandOptions, RunCommandResult, StageControl, StageHaltReason } from "./types.ts";

/** Thrown by `StageControl.check` and `StageControl.sleep` when the stage must stop. Its `reason` says who asked: the operator cancelled, the engine stops, or the limit is exceeded. */
export class StageHalt extends Error {
  readonly reason: StageHaltReason;

  constructor(reason: StageHaltReason, message: string) {
    super(message);
    this.reason = reason;
    this.name = new.target.name;
  }
}

/** What a line of a stage's log may keep. A line of a child's output is as long as the child makes it, and the tail is read at every look. */
export const LINE_CHARS = 4000;
/** How many lines a stage keeps (§6.3.7), and how seldom they are written while the stage runs. */
export const TAIL_LINES = 400;
export const TAIL_WRITE_MS = 500;
/** How many last lines of each stream `runCommand` keeps unless told otherwise. */
export const COMMAND_TAIL = 20;

/** A line as the tail keeps it: one with line breaks in it is several lines, and none is longer than `LINE_CHARS`. */
export function linesOf(text: string): string[] {
  return text.split("\n").map((one) => {
    const line = one.endsWith("\r") ? one.slice(0, -1) : one;
    return line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line;
  });
}

/** A tail with one line more: the last `TAIL_LINES` of it. */
export function appended(tail: string, text: string): string {
  const lines = tail === "" ? [] : tail.split("\n");
  for (const one of linesOf(text)) {
    lines.push(one);
    if (lines.length > TAIL_LINES) lines.shift();
  }
  return lines.join("\n");
}

// ---- the control of a stage ----

/** The control the engine makes, with what `runCommand` looks for in any control it is given. */
export interface StageControlOf extends StageControl {
  /** A line for the stage's log. */
  line(text: string): void;
  /** The clock the limit is measured by. */
  clock(): number;
  /** Why a halt was asked: null while none was. */
  readonly asked: StageHaltReason | null;
  /** Whether the limit is exceeded now. */
  readonly over: boolean;
  /** Looks at the limit while the step runs. The engine calls it at every look: a step may not ask often enough. */
  tick(): void;
}

export interface ControlOptions {
  clock: () => number;
  /** The limit in milliseconds; null when the stage has none. */
  limitMs: number | null;
  /** What the halt says when the limit is exceeded (§6.3.6). */
  timedOut: string;
  /** A line for the stage's log. */
  line(text: string): void;
}

/** Stops a child by its handle. One that ended already, or that the system will not let go, is no error of the halt. */
function stopChild(child: ChildProcess): void {
  try {
    child.kill("SIGKILL");
  } catch {
    // Nothing more to stop.
  }
}

export function createControl(options: ControlOptions): StageControlOf {
  // The limit is measured from the moment the step starts (§6.3.6).
  const startedMs = options.clock();
  let asked: { reason: StageHaltReason; message: string } | null = null;
  const children = new Set<ChildProcess>();
  const sleepers = new Set<() => void>();

  const exceeded = (): boolean => options.limitMs !== null && options.clock() - startedMs >= options.limitMs;

  const halt = (reason: StageHaltReason, message: string): void => {
    // The first reason is the one that stopped the stage; one that comes later says nothing new.
    if (asked === null) asked = { reason, message };
    for (const child of children) stopChild(child);
    children.clear();
    for (const wake of sleepers) wake();
    sleepers.clear();
  };

  /** The halt that was asked, as the step is told of it. */
  const told = (): StageHalt => new StageHalt(asked?.reason ?? "cancel", asked?.message ?? "");

  const check = (): void => {
    if (asked === null && exceeded()) halt("timeout", options.timedOut);
    if (asked !== null) throw told();
  };

  return {
    get stopping(): boolean {
      return asked !== null;
    },
    get asked(): StageHaltReason | null {
      return asked === null ? null : asked.reason;
    },
    get over(): boolean {
      return exceeded();
    },
    check,
    halt,
    tick: (): void => {
      if (asked === null && exceeded()) halt("timeout", options.timedOut);
    },
    child: (child: ChildProcess): void => {
      // A halt asked before is a halt now: the step registered its child too late to be let run.
      if (asked !== null) stopChild(child);
      else children.add(child);
    },
    sleep: (ms: number): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        if (asked !== null) {
          reject(told());
          return;
        }
        const wake = (): void => {
          clearTimeout(timer);
          sleepers.delete(wake);
          reject(told());
        };
        const timer = setTimeout((): void => {
          sleepers.delete(wake);
          // The sleep is over; whether the stage must still stop is looked at now, and not only at the next ask.
          try {
            check();
            resolve();
          } catch (error) {
            reject(error);
          }
        }, ms);
        sleepers.add(wake);
      }),
    line: options.line,
    clock: options.clock,
  };
}

// ---- the tail of a stage's log ----

/** The log of a stage while it runs here (§6.3.7): kept in memory, and written to the stage's row at most every 500 ms. The engine writes it whole when the stage ends. */
export interface StageLog {
  line(text: string): void;
  /** The tail as it is kept now: the last lines, joined with a line break. */
  text(): string;
  /** Writes the tail to the stage's row. Says whether it did: it does nothing once the stage no longer runs, and, unless forced, sooner than 500 ms after the last write. */
  flush(force?: boolean): boolean;
}

export function createTail(ctx: Ctx, runId: string, name: string): StageLog {
  const kept: string[] = [];
  /** The tail as the row last held it. */
  let written = "";
  let lastWrite = ctx.clock();
  /** False once the stage is found not to be running: nothing is written to a stage that ended. */
  let open = true;

  const text = (): string => kept.join("\n");

  return {
    line: (one: string): void => {
      for (const line of linesOf(one)) {
        kept.push(line);
        if (kept.length > TAIL_LINES) kept.shift();
      }
    },
    text,
    flush: (force = false): boolean => {
      const now = text();
      if (!open || now === written || (!force && ctx.clock() - lastWrite < TAIL_WRITE_MS)) return false;
      // In a transaction that looks first: a canceller may have ended the stage since the look.
      const did = tx(ctx.ledger, () => {
        if (stageById(ctx.ledger, runId, name)?.status !== "running") {
          open = false;
          return false;
        }
        changeStage(ctx.ledger, runId, name, { log: now });
        return true;
      });
      if (did) {
        written = now;
        lastWrite = ctx.clock();
      }
      return did;
    },
  };
}

// ---- a child process ----

/** The clock of the control when it is the engine's, so that a test moves it; else the machine's. */
function clockOf(control: StageControl): () => number {
  const clock = (control as Partial<StageControlOf>).clock;
  return typeof clock === "function" ? () => clock.call(control) : () => performance.now();
}

/** Where the lines of the child go: the stage's log when the control has one. */
function linerOf(control: StageControl): ((text: string) => void) | undefined {
  const line = (control as Partial<StageControlOf>).line;
  return typeof line === "function" ? (text: string) => line.call(control, text) : undefined;
}

/** The last lines of one stream of a child, put together from the pieces they come in: a character split in two by a piece is made whole again. */
function streamTail(most: number, line: (text: string) => void): { push(chunk: Buffer | string): void; end(): void; tail(): string } {
  const decoder = new StringDecoder("utf8");
  const kept: string[] = [];
  let rest = "";
  const one = (text: string): void => {
    kept.push(text);
    if (kept.length > most) kept.shift();
    line(text);
  };
  return {
    push: (chunk) => {
      rest += typeof chunk === "string" ? chunk : decoder.write(chunk);
      const parts = rest.split("\n");
      rest = parts.pop() ?? "";
      for (const part of parts) one(part);
    },
    // What was left without a line break at the end of the stream is a line too.
    end: (): void => {
      rest += decoder.end();
      if (rest !== "") one(rest);
      rest = "";
    },
    tail: (): string => kept.join("\n"),
  };
}

/** Starts a child without a shell and without a window, keeps its last lines, stops it by its handle when the control halts, and throws `StageHalt`. */
export function runCommand(control: StageControl, file: string, args: string[], options: RunCommandOptions): Promise<RunCommandResult> {
  control.check();
  const clock = clockOf(control);
  const line = linerOf(control);
  const most = options.tail === undefined ? COMMAND_TAIL : Math.max(0, Math.trunc(options.tail));
  const started = clock();
  const child = (options.spawn ?? spawn)(file, args, { cwd: options.cwd, env: options.env ?? process.env, windowsHide: true, shell: false });
  // Registered before anything is read of it: a halt asked in between stops it now.
  control.child(child);
  // A line of the child's error output is told apart in the log from one of its output.
  const out = streamTail(most, (text) => line?.(text));
  const err = streamTail(most, (text) => line?.(`stderr: ${text}`));
  return new Promise<RunCommandResult>((resolve, reject) => {
    let settled = false;
    child.stdout?.on("data", (chunk: Buffer | string) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer | string) => err.push(chunk));
    // It ends at the first of the two: a child that could not be started says why, and has no code.
    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      out.end();
      err.end();
      const result: RunCommandResult = {
        // A child the control stopped has no code of its own.
        code: control.stopping ? null : code,
        ms: clock() - started,
        stdoutTail: out.tail(),
        stderrTail: err.tail(),
      };
      // And once more after the child: a halt that came while it ran is not missed.
      try {
        control.check();
      } catch (error) {
        reject(error);
        return;
      }
      resolve(result);
    };
    child.once("error", (error: Error) => {
      err.push(`${error.message}\n`);
      finish(null);
    });
    child.once("close", (code) => finish(code));
  });
}
