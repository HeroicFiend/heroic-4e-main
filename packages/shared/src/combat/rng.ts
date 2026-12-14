/**
 * Engine RNG adapters. The engine only ever calls `die(sides)`; every
 * result is appended to state.rngLog by the engine itself, so the same
 * command sequence + rngLog replays bit-for-bit.
 */

import { mulberry32, seedFrom } from '../proving/rng.js';
import type { EngineRng } from './types.js';

/** Seeded RNG (mulberry32, the Forge's generator family). */
export function seededRng(seed: number, ...labels: Array<string | number>): EngineRng {
  const next = mulberry32(labels.length ? seedFrom(seed, ...labels) : seed >>> 0);
  return { die: (sides: number) => Math.floor(next() * sides) + 1 };
}

/** Replays a recorded die log; throws when the log runs dry (a replay
 *  that needs more rolls than were recorded is a divergence). */
export function playbackRng(log: readonly number[]): EngineRng & { cursor: () => number } {
  let i = 0;
  return {
    die: (sides: number) => {
      if (i >= log.length) throw new Error(`[combat] replay rng exhausted at roll ${i} (d${sides})`);
      const v = log[i++];
      if (v < 1 || v > sides) throw new Error(`[combat] replay rng mismatch at roll ${i - 1}: ${v} is not a d${sides}`);
      return v;
    },
    cursor: () => i,
  };
}

/** Scripted RNG for tests: returns the queued values first (a queued value
 *  must fit the die it is asked for), then falls back to a seeded stream.
 *  `queue('d20', 20)` forces the next d20 without disturbing damage dice. */
export function scriptedRng(seed = 1): EngineRng & { queue: (sides: number, ...values: number[]) => void; queued: () => number } {
  const fallback = seededRng(seed);
  const queues = new Map<number, number[]>();
  return {
    die: (sides: number) => {
      const q = queues.get(sides);
      if (q && q.length > 0) return q.shift()!;
      return fallback.die(sides);
    },
    queue: (sides: number, ...values: number[]) => {
      const q = queues.get(sides) ?? [];
      for (const v of values) {
        if (v < 1 || v > sides) throw new Error(`scriptedRng: ${v} is not a d${sides}`);
        q.push(v);
      }
      queues.set(sides, q);
    },
    queued: () => [...queues.values()].reduce((s, q) => s + q.length, 0),
  };
}
