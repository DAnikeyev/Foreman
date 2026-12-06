#!/usr/bin/env node
// The entry of the command line (§7.11): the shebang, and `runCli`, whose code is given to
// `process.exitCode`. `process.exit` is never called: it would cut short a server that is stopping,
// and a process ends by itself once nothing is left on its event loop.
import { processIo } from "./output.ts";
import { runCli } from "./run.ts";
import { deps } from "./wiring.ts";

void runCli(process.argv.slice(2), deps, processIo()).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // Not reached while `runCli` prints its own errors; said all the same, so that a process never ends without a word.
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  },
);
