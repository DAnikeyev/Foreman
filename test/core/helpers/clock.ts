// A clock a test moves: it never moves by itself.
export interface FakeClock {
  now(): number;
  set(ms: number): void;
  advance(ms: number): void;
}

const START = Date.parse("2026-01-15T09:00:00.000Z");

/** A clock that does not move by itself. `start` is 2026-01-15T09:00:00.000Z unless given. */
export function fakeClock(start?: number): FakeClock {
  let at = start ?? START;
  return {
    now: () => at,
    set: (ms) => {
      at = ms;
    },
    advance: (ms) => {
      at += ms;
    },
  };
}
