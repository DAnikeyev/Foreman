// Written before any area is built, and changed by nobody (docs/ARCHITECTURE.md, section 7.11): the command line's
// `deps` live in src/app/wiring.ts, which the composition root writes at its step (section 7.13). This line hands them on.
export { deps } from "../app/wiring.ts";
