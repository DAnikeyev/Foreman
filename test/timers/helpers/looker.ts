// A process that begins the looks of the timers and ends without stopping them: the looks must not
// hold it up. test/timers/start.test.ts starts it with Node itself.
import { closeCtx, openCtx } from "../../../src/core/index.ts";
import { createTimers } from "../../../src/timers/index.ts";

const [root, lookText] = process.argv.slice(2);
const ctx = openCtx(root);
createTimers(ctx).start(Number(lookText));
closeCtx(ctx);
