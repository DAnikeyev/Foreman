// Copies the page's static files to dist/web, where the built server serves them from. The page is
// plain files the typecheck and the compiler pass over, so the build has to carry it across itself.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "src", "web");
const to = join(root, "dist", "web");

if (!readdirSync(from).includes("index.html")) {
  console.error(`copy-web: ${join("src", "web", "index.html")} is not there: the page has no document to serve`);
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const file of readdirSync(from)) copyFileSync(join(from, file), join(to, file));
