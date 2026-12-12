// A grandchild of the talker: it keeps the pipes it inherited open for as long as it is told, and then
// goes by itself. It is started by talker.ts, and only there. With TALK_IGNORE_TERM it lets a term pass:
// a helper of a program that does not hear a stop, as only a kill ends. Once it is as its environment
// says, it writes its pid to the file TALK_READY_FILE names, when one is named: until then a signal
// reaches a program still starting, which has no handler for it.
import { writeFileSync } from "node:fs";
const ms = Number(process.argv[2] ?? 3000);
if (process.env.TALK_IGNORE_TERM !== undefined) process.on("SIGTERM", () => undefined);
const ready = process.env.TALK_READY_FILE;
if (ready !== undefined) writeFileSync(ready, `${process.pid}\n`);
setTimeout(() => undefined, Number.isFinite(ms) ? Math.min(ms, 20_000) : 3000);
