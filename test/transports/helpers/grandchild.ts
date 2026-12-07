// A grandchild of the talker: it keeps the pipes it inherited open for as long as it is told, and then
// goes by itself. It is started by talker.ts, and only there.
const ms = Number(process.argv[2] ?? 3000);
setTimeout(() => undefined, Number.isFinite(ms) ? Math.min(ms, 20_000) : 3000);
