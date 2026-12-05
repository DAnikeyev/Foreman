// The consumer stands for a user's project: a TypeScript file run directly by Node that
// imports the packed package. The smoke script copies it out of the source tree first, so
// nothing but the installed tarball can satisfy its import.
import { NAME } from "@danikeyev/foreman";

if (NAME !== "foreman") {
  throw new Error(`the package exported ${NAME}, expected "foreman"`);
}

console.log(JSON.stringify({ ok: true, package: NAME }));
