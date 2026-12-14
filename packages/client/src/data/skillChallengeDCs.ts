/**
 * Difficulty Class by level — the post-errata Rules Compendium table used
 * for skill challenges and improvised checks. Easy / Moderate / Hard.
 *
 * 0.8.317 (E1): the table lives in shared (`rules/skillDcs.ts`) so the engine reads the same numbers for a check a
 * power calls for without printing a DC; re-exported here so every existing import keeps working.
 */
export { DC_BY_LEVEL, dcsForLevel, moderateDc, type LevelDCs } from '@heroic4e/shared/rules/skillDcs.js';

/** Successes required before 3 failures, by complexity 1–5 (DMG). */
export const COMPLEXITY_SUCCESSES = [4, 6, 8, 10, 12] as const;

/** XP award: a skill challenge is worth complexity × one standard monster
 *  of its level (DMG). */
export { XP_BY_LEVEL } from '../engine/monsterMath.js';

export const SKILL_NAMES = [
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
  'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
  'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery',
] as const;
