// A company module of the tests whose step waits (§6.3.11): it returns once a named file is there,
// and until then it sleeps through its control, so that a halt ends the wait. A test copies this file
// into the company it makes; the server of the test loads it from there, and a run at this step is
// one that is open: a server that is stopped hard leaves it so, and the next one runs it again.
//
// The step is idempotent as a step must be: run again, it only waits for the same file.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Module } from "@danikeyev/foreman";

/** The file the step waits for, relative to the root: the test writes it when the run may go on. */
export const GO_AHEAD = "company/wait/go-ahead";

/** The id of the step, as `pipeline.json` names it: "{module id}:{name}" (§6.3.11). */
const STEP = "fixture:wait-for-file";

export default function waiting(): Module {
  return {
    id: "fixture",
    title: "Fixture",
    steps: [
      {
        id: STEP,
        title: "Wait for a file",
        effect: "internal",
        run: async ({ ctx, log, control }) => {
          const file = join(ctx.root, ...GO_AHEAD.split("/"));
          log(`waiting for ${GO_AHEAD}`);
          while (!existsSync(file)) await control.sleep(100);
          log(`${GO_AHEAD} is there`);
        },
      },
    ],
  };
}
