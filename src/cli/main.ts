#!/usr/bin/env node
// Placeholder CLI entry: the real commands arrive with the kernel. Every command prints
// exactly one JSON line, so this one does too.
const [command = "help"] = process.argv.slice(2);

console.log(
  JSON.stringify({
    command,
    status: "scaffold",
    note: "Foreman is an early scaffold; no commands are built yet.",
  }),
);
