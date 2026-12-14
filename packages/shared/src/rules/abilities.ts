/**
 * Ability score calculations — point buy, racial bonuses, level boosts.
 *
 * Ported from:
 * - packages/client/src/stores/builder.ts (lines 218-233)
 * - packages/client/src/components/builder/BuilderAbilities.vue (lines 17-53)
 */

import type { AbilityKey, AbilityScores, Tier } from './types.js';
import {
  ABILITY_KEYS, ABILITY_BOOST_LEVELS, POINT_BUY_BUDGET,
  PB_COST_LOW, PB_COST_NORMAL, PB_SCORE_MIN_LOW, PB_SCORE_MAX,
  TIER_BOUNDARIES,
} from './constants.js';

/** Calculate ability modifier: floor((score - 10) / 2). */
export function modifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

/** Calculate half-level bonus: floor(level / 2). */
export function halfLevel(level: number): number {
  return Math.floor(level / 2);
}

/** Determine the tier for a given level. */
export function getTier(level: number): Tier {
  if (level >= TIER_BOUNDARIES.epic.min) return 'epic';
  if (level >= TIER_BOUNDARIES.paragon.min) return 'paragon';
  return 'heroic';
}

/**
 * Calculate total point-buy cost for a set of ability scores.
 * One ability is designated as the "low" score (starts at 8, uses PB_COST_LOW).
 * All others start at 10 and use PB_COST_NORMAL.
 */
export function calculatePointBuyCost(scores: AbilityScores, lowScoreKey: AbilityKey): number {
  let total = 0;
  for (const key of ABILITY_KEYS) {
    const score = scores[key];
    if (key === lowScoreKey) {
      total += PB_COST_LOW[score] ?? 0;
    } else {
      total += PB_COST_NORMAL[score] ?? 0;
    }
  }
  return total;
}

/** Check if a point-buy allocation is within the 22-point budget. */
export function isValidPointBuy(scores: AbilityScores, lowScoreKey: AbilityKey): boolean {
  const cost = calculatePointBuyCost(scores, lowScoreKey);
  if (cost > POINT_BUY_BUDGET) return false;

  // Validate score ranges
  for (const key of ABILITY_KEYS) {
    const score = scores[key];
    const min = key === lowScoreKey ? PB_SCORE_MIN_LOW : PB_SCORE_MIN_LOW + 2; // 8 or 10
    if (score < min || score > PB_SCORE_MAX) return false;
  }
  return true;
}

/** Returns the remaining points in a point-buy allocation. */
export function pointBuyRemaining(scores: AbilityScores, lowScoreKey: AbilityKey): number {
  return POINT_BUY_BUDGET - calculatePointBuyCost(scores, lowScoreKey);
}

/** Apply racial ability bonuses to base scores. */
export function applyRacialBonuses(
  base: AbilityScores,
  racial: Partial<AbilityScores>,
): AbilityScores {
  return {
    Str: base.Str + (racial.Str || 0),
    Con: base.Con + (racial.Con || 0),
    Dex: base.Dex + (racial.Dex || 0),
    Int: base.Int + (racial.Int || 0),
    Wis: base.Wis + (racial.Wis || 0),
    Cha: base.Cha + (racial.Cha || 0),
  };
}

/**
 * Calculate total ability score boosts from level-up choices.
 * At levels 4, 8, 14, 18, 24, 28, characters choose +1 to two abilities.
 *
 * @param boosts - Map of level -> chosen ability keys
 * @param currentLevel - Current character level
 * @returns Partial ability scores with accumulated boosts
 */
export function calculateLevelBoostTotals(
  boosts: Record<number, AbilityKey[]>,
  currentLevel: number,
): Partial<AbilityScores> {
  const totals: Partial<AbilityScores> = {};
  for (const boostLevel of ABILITY_BOOST_LEVELS) {
    if (boostLevel > currentLevel) break;
    const chosen = boosts[boostLevel];
    if (!chosen) continue;
    for (const key of chosen) {
      totals[key] = (totals[key] || 0) + 1;
    }
  }
  return totals;
}

/**
 * Calculate final total ability scores from all sources.
 */
export function calculateTotalScores(
  base: AbilityScores,
  racial: Partial<AbilityScores>,
  levelBoosts: Partial<AbilityScores>,
): AbilityScores {
  return {
    Str: base.Str + (racial.Str || 0) + (levelBoosts.Str || 0),
    Con: base.Con + (racial.Con || 0) + (levelBoosts.Con || 0),
    Dex: base.Dex + (racial.Dex || 0) + (levelBoosts.Dex || 0),
    Int: base.Int + (racial.Int || 0) + (levelBoosts.Int || 0),
    Wis: base.Wis + (racial.Wis || 0) + (levelBoosts.Wis || 0),
    Cha: base.Cha + (racial.Cha || 0) + (levelBoosts.Cha || 0),
  };
}

/**
 * Get the list of pending ability boost levels (levels where
 * the character still needs to choose which abilities to boost).
 */
export function getPendingBoostLevels(
  currentLevel: number,
  boosts: Record<number, AbilityKey[]>,
): number[] {
  return ABILITY_BOOST_LEVELS
    .filter(l => l <= currentLevel)
    .filter(l => !boosts[l] || boosts[l].length < 2);
}

/** Default scores — all 10s. */
export const DEFAULT_SCORES: AbilityScores = {
  Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10,
};
