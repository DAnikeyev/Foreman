// A second process on one ledger: what two servers would be, or a server and a command. Two of these
// are started on one ledger, and a round goes like this. The second says it is at the door, and waits
// for a file. The first waits for a file that says "go" and calls `check`; inside its action, with the
// write lock held, it writes that file, waits until the second has said it is there, and holds the
// lock a second longer. The second then calls `check` while the lock is held: it must wait at the
// door, and then find no due row. Which process is which changes every round. So nothing depends on
// how fast a process starts. The tests of the never-twice rule start it with Node itself:
// test/timers/processes.test.ts.
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { closeCtx, openCtx } from "../../../src/core/index.ts";
import { createTimers } from "../../../src/timers/index.ts";

const [root, dir, name, roundsText] = process.argv.slice(2);
const rounds = Number(roundsText ?? 1);
/** How long the first process holds the write lock after the second is at the door. */
const HOLD_MS = 1000;

/** Waits for a file by looking again every millisecond, without heating the processor. */
function waitFor(file: string): void {
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const deadline = performance.now() + 30_000;
  while (!existsSync(file)) {
    if (performance.now() > deadline) throw new Error(`nothing came: ${file} was not written in 30 s`);
    Atomics.wait(gate, 0, 0, 1);
  }
}

/** Blocks the thread for some milliseconds: what an action does that takes its time. */
function hold(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // The wait is the point.
  }
}

/** Written whole or not at all: the test reads the file the moment it is there. */
function publish(file: string, text: string): void {
  writeFileSync(`${file}.part`, text);
  renameSync(`${file}.part`, file);
}

const ctx = openCtx(root);
const timers = createTimers(ctx);
let fired = 0;
/** Of the round: the file that says the lock is held, and the one that says the second is at the door. */
let signals = { holding: "", atDoor: "" };
timers.register({
  id: "race",
  title: "Race",
  spec: { kind: "interval", everyMinutes: 15 },
  fire: () => {
    fired += 1;
    writeFileSync(signals.holding, "the write lock is held");
    // The lock is not let go before the other process is there to ask for it.
    waitFor(signals.atDoor);
    hold(HOLD_MS);
    return { note: `race fired ${fired}` };
  },
});
// Said only now: the ledger is open and the row is registered, so nothing of the start needs the
// write lock again. A process that opened its ledger while the other held the lock would be refused.
writeFileSync(join(dir, `ready.${name}`), "");

for (let round = 1; round <= rounds; round += 1) {
  const first = (round % 2 === 1) === (name === "a");
  if (first) {
    signals = { holding: join(dir, `holding.${round}`), atDoor: join(dir, `at-door.${name === "a" ? "b" : "a"}.${round}`) };
    waitFor(join(dir, `go.${round}`));
  } else {
    writeFileSync(join(dir, `at-door.${name}.${round}`), "");
    waitFor(join(dir, `holding.${round}`));
  }
  const started = performance.now();
  const done = timers.check();
  const tookMs = Math.round(performance.now() - started);
  publish(join(dir, `${name}.${round}`), JSON.stringify({ round, first, fired, done, tookMs }));
}
closeCtx(ctx);
