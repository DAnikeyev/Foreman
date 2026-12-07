// What the tests that start real children share (headless-process.test.ts): the talker as the program
// of a transport (talker.ts), what the talker said in its log, how a process is asked whether it lives
// and is ended by its pid, and what a failed talker left behind. Nothing here calls a model, needs a
// network or opens a window. The waits are by the clock of the machine; the clock of the ledger stands
// still.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Job } from "../../../src/jobs/index.ts";
import { createHeadlessTransport } from "../../../src/transports/index.ts";
import type { HeadlessConfig, TransportDeps, TransportHandle } from "../../../src/transports/index.ts";
import { sleep, until } from "../../core/helpers/world.ts";
import type { Rig } from "./rig.ts";

/** The talker (talker.ts), as a path: started with `process.execPath`. */
export const TALKER = join(dirname(fileURLToPath(import.meta.url)), "talker.ts");
/** What the tests call the talker, as a file of the company gives a program its title. */
export const TITLE = "Talker";
/** The most a test waits for a program of Node to start, to write and to end. Past it something is wrong, and the test says so. */
export const PATIENCE = 20_000;
/** How long a child told to stay stays at the most, unless a test stops it: no child outlives its test. */
export const A_WHILE = "8000";

/** Where the talker of a test writes what it was given: a file of the temporary folder, which goes with it. */
export const talkerLog = (r: Rig): string => join(r.world.root, "talker.log");

/** Starts the transport "cli" on the queue of the rig, with the talker as its program. It is stopped before the world closes, whatever became of the test. */
export function startReal(r: Rig, config: Partial<HeadlessConfig> = {}, deps: Partial<TransportDeps> = {}): TransportHandle {
  const definition = createHeadlessTransport({
    id: "cli",
    title: TITLE,
    command: ["{node}", TALKER, "--log", talkerLog(r), "--prompt-file", "{promptFile}", "--job", "{job}"],
    concurrency: 1,
    cwd: ".",
    env: {},
    ...config,
  });
  const handle = definition.start({
    ctx: r.world.ctx,
    queue: r.queue,
    lookMs: 20,
    // A real wait between two looks, and a short one.
    sleep: (ms) => sleep(Math.min(ms, 20)),
    // What the transport says is looked at in the tests with the fake child; here it would only be noise.
    log: () => undefined,
    ...deps,
  });
  r.stops.push(handle);
  return handle;
}

/** What the talker wrote to its log: one object a line. A line read before it was whole is left out: it is whole at the next look. */
export function talkerSaid(r: Rig): Record<string, unknown>[] {
  const path = talkerLog(r);
  if (!existsSync(path)) return [];
  const said: Record<string, unknown>[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      said.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // Half a line: not whole yet.
    }
  }
  return said;
}

/** Whether a process of the machine runs under `pid`. Asked with signal 0, which stops nothing. No pid is no process. */
export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends a process by its pid, never by its name, and waits until it is gone. Asked of one that is gone, it does nothing. */
export async function endProcess(pid: number): Promise<void> {
  if (!alive(pid)) return;
  try {
    process.kill(pid);
  } catch {
    // It went between the two questions.
  }
  await until(() => !alive(pid), `the process ${pid} to be gone`, PATIENCE);
}

/** What the talker writes from line `from` to line `to`; each line is `width` characters long unless that is 0. */
export const lines = (from: number, to: number, width = 0): string[] => Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`.padEnd(width, "."));

/** Starts the talker with `env` on `job`, waits for its attempt to be failed, and gives what was kept of what it wrote: the whole tail, the reason of the attempt, and the error of the job, which says how many attempts it has had. */
export async function failedSaying(r: Rig, job: Job, env: Record<string, string>): Promise<{ tail: string; reason: string; error: string }> {
  const it = startReal(r, { env });
  await until(() => r.queue.get(job.id)?.status === "queued", "the attempt to be failed", PATIENCE);
  return { tail: it.state().lastExit?.tail ?? "", reason: String(r.attempts()[0]?.error ?? ""), error: r.queue.get(job.id)?.error ?? "" };
}
