/**
 * Proving Grounds — seeded RNG.
 *
 * mulberry32, the SAME generator the Dungeon Forge uses
 * (client/engine/dungeonGen.ts) so a delve seed and a decision seed live in
 * one family. Deliberately mirrored here rather than imported: shared must
 * not depend on the client package, and the algorithm is eight lines.
 *
 * Scope note (integrity model): seeded RNG governs DECISIONS (tiebreaks,
 * candidate ordering) and headless-battery dice only. Live table dice stay
 * on the untouched client paths and are recorded, not derived.
 */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over the parts — derive stable sub-seeds from a run seed plus a
 *  label ("decide:round3:tok-abc") so streams never collide or reorder. */
export function seedFrom(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  }
  return h >>> 0;
}

export function rollDie(rng: Rng, sides: number): number {
  return Math.floor(rng() * sides) + 1;
}

export function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}
