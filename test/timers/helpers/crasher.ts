// A process that is stopped inside the transaction that spends a moment: its action has written, and
// the schedule has moved, and neither is committed. It waits inside its action until the test stops
// it by its handle. test/timers/processes.test.ts starts it with Node itself.
import { writeFileSync } from "node:fs";
import { addEvent, iso, openCtx } from "../../../src/core/index.ts";
import { createTimers } from "../../../src/timers/index.ts";

const [root, inside] = process.argv.slice(2);
const ctx = openCtx(root);
const timers = createTimers(ctx);
timers.register({
  id: "crash",
  title: "Crash",
  spec: { kind: "interval", everyMinutes: 15 },
  fire: (action) => {
    addEvent(action.ledger, { at: iso(action.clock()), kind: "test.wrote", message: "written inside the action, before the crash" });
    writeFileSync(inside, "inside the action");
    // Spins until the process is stopped by its handle: a transaction that never ends.
    for (;;) {
      // The wait is the point.
    }
  },
});
timers.check();
