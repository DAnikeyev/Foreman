// Not built yet: pipeline. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.6);
// the builder of the area writes the bodies.

import type { RunCommandOptions, RunCommandResult, StageControl, StageHaltReason } from "./types.ts";

/** Thrown by `StageControl.check` and `StageControl.sleep` when the stage must stop. The class is in control.ts. */
export class StageHalt extends Error {
  readonly reason: StageHaltReason;

  constructor(reason: StageHaltReason, message: string) {
    super(message);
    this.reason = reason;
    throw new Error('not built yet: pipeline');
  }
}

/** Starts a child without a shell and without a window, keeps its last lines, stops it by its handle when the control halts, and throws `StageHalt`. */
export function runCommand(control: StageControl, file: string, args: string[], options: RunCommandOptions): Promise<RunCommandResult> {
  throw new Error('not built yet: pipeline');
}
