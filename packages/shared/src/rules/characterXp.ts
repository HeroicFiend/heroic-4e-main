/**
 * Character XP advancement (PHB p.29 table) + award-splitting math.
 *
 * Powers campaign XP tracking (roadmap A1): the DM awards XP from the
 * VTT, totals accumulate per character in campaign state (NEVER inside
 * the builder payload — builds stay portable), and these helpers turn a
 * total into "level N, M xp to next".
 */
import { MAX_LEVEL } from './constants.js';

/** Cumulative XP required to BE each level (index = level, 1-based). */
export const XP_FOR_LEVEL: readonly number[] = [
  0,        // level 0 sentinel (unused)
  0,        // 1
  1_000,    // 2
  2_250,    // 3
  3_750,    // 4
  5_500,    // 5
  7_500,    // 6
  10_000,   // 7
  13_000,   // 8
  16_500,   // 9
  20_500,   // 10
  26_000,   // 11
  32_000,   // 12
  39_000,   // 13
  47_000,   // 14
  57_000,   // 15
  69_000,   // 16
  83_000,   // 17
  99_000,   // 18
  119_000,  // 19
  143_000,  // 20
  175_000,  // 21
  210_000,  // 22
  255_000,  // 23
  310_000,  // 24
  375_000,  // 25
  450_000,  // 26
  550_000,  // 27
  675_000,  // 28
  825_000,  // 29
  1_000_000, // 30
];


/** The level a character with `xp` total experience has earned. */
export function levelForXp(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) return 1;
  for (let lvl = MAX_LEVEL; lvl >= 1; lvl--) {
    if (xp >= XP_FOR_LEVEL[lvl]) return lvl;
  }
  return 1;
}

/** Cumulative XP required to be `level` (clamped 1..30). */
export function xpForLevel(level: number): number {
  const lvl = Math.min(MAX_LEVEL, Math.max(1, Math.round(level) || 1));
  return XP_FOR_LEVEL[lvl];
}

/** XP still needed to reach the next level, or null at level 30. */
export function xpToNextLevel(xp: number): { nextLevel: number; needed: number } | null {
  const lvl = levelForXp(xp);
  if (lvl >= MAX_LEVEL) return null;
  return { nextLevel: lvl + 1, needed: XP_FOR_LEVEL[lvl + 1] - Math.max(0, xp) };
}

/**
 * Split a total evenly across characters, deterministically: floor share
 * for everyone, remainder distributed one point at a time in list order
 * (4e tables round in the party's favor at the front of the marching
 * order; more practically, re-running the same award yields the same
 * numbers).
 */
export function splitXpEvenly(total: number, charIds: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const n = charIds.length;
  if (n === 0) return out;
  const t = Math.max(0, Math.round(total) || 0);
  const base = Math.floor(t / n);
  let remainder = t - base * n;
  for (const id of charIds) {
    out[id] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
  }
  return out;
}
