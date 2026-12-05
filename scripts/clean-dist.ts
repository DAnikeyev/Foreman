// tsc never removes what it emitted before, so a renamed source would keep its old output in
// dist/, and npm would pack it. Every build starts from an empty folder.
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

rmSync(join(root, "dist"), { recursive: true, force: true });
