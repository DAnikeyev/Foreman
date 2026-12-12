// The doctor's one probe of the port (§6.20, §6.21), turned into a finding. The probe itself is the
// launcher's: health is given what answered and says what it means, so one reading serves a command
// with a server and one without.
import { isAbsolute } from "node:path";
import type { Ctx } from "../core/index.ts";
import { isRecord, sameRoot } from "../core/index.ts";
import { finding } from "./codes.ts";
import type { Finding } from "./types.ts";

/** A path as a message shows it is cut: it can be long, and a message is read. */
const SHOWN_CHARS = 200;

/** The company whose server answered `/api/health`, as its `app.root` names it (§6.19); undefined when the answer is not a server's. */
function companyOf(answer: unknown): string | undefined {
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.app) || typeof answer.app.root !== "string" || answer.app.root === "") {
    return undefined;
  }
  return answer.app.root;
}

/** What the probe of the port turned into: `answer` is the JSON that answered, or null when nothing did. */
export function serverFinding(ctx: Ctx, port: number, answer: unknown): Finding | null {
  if (answer === null || answer === undefined) {
    return finding("server.absent", `The server is not running on http://127.0.0.1:${port}.`, `${ctx.company.cli} start`);
  }
  const other = companyOf(answer);
  // The same folder, as the disk names both. A root that is not absolute is not one: the answer is another program's, whatever it would name from here.
  if (other !== undefined && isAbsolute(other)) {
    if (sameRoot(other, ctx.root)) return null;
    return finding(
      "server.foreign",
      `port ${port} is taken by Foreman of another company (${other.length > SHOWN_CHARS ? `${other.slice(0, SHOWN_CHARS)}…` : other}): change server.port in company/config/company.json`,
      "Change server.port in company/config/company.json.",
    );
  }
  return finding(
    "server.foreign",
    `port ${port} is taken by another program: change server.port in company/config/company.json`,
    "Change server.port in company/config/company.json.",
  );
}
