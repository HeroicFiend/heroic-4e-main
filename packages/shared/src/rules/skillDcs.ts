/**
 * Difficulty Class by level — the post-errata Rules Compendium table (p.126) used for skill challenges, improvised
 * checks and, since 0.8.317, a check a power calls for without printing a DC. Easy / Moderate / Hard.
 *
 * 0.8.317 (E1): moved here from the client's `data/skillChallengeDCs.ts` (which re-exports it) so the ENGINE can
 * read the same numbers: one table, one definition.
 *
 * NOTE: encoded from the commonly-circulated RC (2010) table; spot-check against the book if a table dispute ever
 * hinges on a single DC.
 */
export interface LevelDCs { easy: number; moderate: number; hard: number }

export const DC_BY_LEVEL: Record<number, LevelDCs> = {
  1:  { easy: 8,  moderate: 12, hard: 19 },
  2:  { easy: 9,  moderate: 13, hard: 20 },
  3:  { easy: 9,  moderate: 13, hard: 21 },
  4:  { easy: 10, moderate: 14, hard: 21 },
  5:  { easy: 10, moderate: 15, hard: 22 },
  6:  { easy: 11, moderate: 15, hard: 23 },
  7:  { easy: 11, moderate: 16, hard: 23 },
  8:  { easy: 12, moderate: 16, hard: 24 },
  9:  { easy: 12, moderate: 17, hard: 25 },
  10: { easy: 13, moderate: 18, hard: 26 },
  11: { easy: 13, moderate: 19, hard: 27 },
  12: { easy: 14, moderate: 20, hard: 28 },
  13: { easy: 14, moderate: 20, hard: 29 },
  14: { easy: 15, moderate: 21, hard: 29 },
  15: { easy: 15, moderate: 22, hard: 30 },
  16: { easy: 16, moderate: 22, hard: 31 },
  17: { easy: 16, moderate: 23, hard: 31 },
  18: { easy: 17, moderate: 23, hard: 32 },
  19: { easy: 17, moderate: 24, hard: 33 },
  20: { easy: 18, moderate: 25, hard: 34 },
  21: { easy: 19, moderate: 26, hard: 35 },
  22: { easy: 20, moderate: 27, hard: 36 },
  23: { easy: 20, moderate: 27, hard: 37 },
  24: { easy: 21, moderate: 28, hard: 37 },
  25: { easy: 21, moderate: 29, hard: 38 },
  26: { easy: 22, moderate: 29, hard: 39 },
  27: { easy: 22, moderate: 30, hard: 39 },
  28: { easy: 23, moderate: 30, hard: 40 },
  29: { easy: 23, moderate: 31, hard: 41 },
  30: { easy: 24, moderate: 32, hard: 42 },
};

export function dcsForLevel(level: number): LevelDCs {
  const l = Math.max(1, Math.min(30, Math.round(Number.isFinite(level) ? level : 1)));
  return DC_BY_LEVEL[l];
}

/** The moderate DC for a level — what a check a card calls for without printing a DC is made against. */
export function moderateDc(level: number): number {
  return dcsForLevel(level).moderate;
}
