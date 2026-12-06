#!/usr/bin/env node
// Not built yet: cli. Every command prints exactly one JSON line with ok (docs/ARCHITECTURE.md,
// section 6.18), so this one does too, until the builder of the command line arrives (section 7.11).
const [command = "help"] = process.argv.slice(2);

console.log(
  JSON.stringify({
    ok: false,
    command,
    error: "not built yet: cli",
  }),
);
