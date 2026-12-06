// A fake for node:child_process `spawn`, and the child it gives back. It says what the transport asked
// to start, and it lets a test end a child as it chooses: by its own exit, by a failure to start, or
// left running until the transport stops it. No program runs.
import type { SpawnOptions, SpawnedChild, Spawner } from "../../../src/transports/index.ts";

export interface FakeChild extends SpawnedChild {
  /** The program ended by itself, with `code`. Nothing happens to a child that ended already. */
  exit(code: number | null): void;
  /** The program could not be started: the system said `error`. */
  never(error: Error): void;
  /** How many times the transport stopped it by its handle. */
  readonly stops: number;
  /** Whether the child is gone, however it went. */
  readonly ended: boolean;
}

export interface Start {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
  readonly child: FakeChild;
}

export interface FakeSpawn extends Spawner {
  /** Every start, in their order. */
  readonly starts: Start[];
  /** What the fake program does once it is started. Left out, it runs until a test ends it. What it throws is let go: a fake never fails the process. */
  onSpawn?: (start: Start) => void | Promise<void>;
}

/** A pid no process runs under, as every fake child's: high, and so not one a system hands out soon. */
export const FAKE_PID = 4_000_004;

/** A child that runs until a test ends it. A stop ends it a turn later, as a real one does. */
export function fakeChild(pid: number | null = FAKE_PID): FakeChild {
  let settle: { resolve(exit: { code: number | null }): void; reject(error: Error): void };
  const exited = new Promise<{ code: number | null }>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let ended = false;
  let stops = 0;
  const end = (how: () => void): void => {
    if (ended) return;
    ended = true;
    how();
  };
  return {
    pid,
    exited,
    get stops() {
      return stops;
    },
    get ended() {
      return ended;
    },
    exit: (code) =>
      end(() => {
        settle.resolve({ code });
      }),
    never: (error) =>
      end(() => {
        settle.reject(error);
      }),
    kill() {
      stops += 1;
      setImmediate(() => end(() => settle.resolve({ code: null })));
    },
  };
}

/** The fake spawner: it starts a fake child for every call, and keeps what each was asked to start. A test says what the fake program does in `onSpawn`. */
export function fakeSpawner(): FakeSpawn {
  let spawn: FakeSpawn;
  // The function reads the spawn it is part of, so that a test may set `onSpawn` after the spawner was made.
  spawn = Object.assign(
    (file: string, args: string[], options: SpawnOptions): SpawnedChild => {
      const child = fakeChild();
      const start: Start = { file, args, options, child };
      spawn.starts.push(start);
      void Promise.resolve()
        .then(() => spawn.onSpawn?.(start))
        .catch(() => undefined);
      return child;
    },
    { starts: [] as Start[], onSpawn: undefined as FakeSpawn["onSpawn"] },
  );
  return spawn;
}
