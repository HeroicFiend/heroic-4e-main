/**
 * D&D 4e Encounter Budget Calculator
 *
 * XP budgets from DMG p.56. Standard encounter = 1 monster per PC at party level.
 * Easy = 75% of standard, Hard = 125% of standard.
 *
 * Uses XP_BY_LEVEL from monsterMath.ts as the base XP per standard monster at each level.
 */

import { XP_BY_LEVEL } from '../engine/monsterMath.js';

export interface EncounterBudget {
  /** Total XP for an easy encounter (75% of standard). */
  easy: number;
  /** Total XP for a standard encounter (1 monster per PC at party level). */
  standard: number;
  /** Total XP for a hard encounter (125% of standard). */
  hard: number;
}

/**
 * Calculate XP budget thresholds for a party.
 * @param partySize Number of PCs
 * @param partyLevel Average party level (1–30)
 */
export function calculateEncounterBudget(partySize: number, partyLevel: number): EncounterBudget {
  const level = Math.max(1, Math.min(40, Math.round(partyLevel)));
  const baseXpPerMonster = XP_BY_LEVEL[level] ?? 100;
  const standardTotal = baseXpPerMonster * partySize;

  return {
    easy: Math.round(standardTotal * 0.75),
    standard: standardTotal,
    hard: Math.round(standardTotal * 1.25),
  };
}

export type EncounterDifficulty = 'trivial' | 'easy' | 'standard' | 'hard' | 'deadly';

/**
 * Determine encounter difficulty from total monster XP vs party budget.
 */
export function getEncounterDifficulty(monsterXpTotal: number, budget: EncounterBudget): EncounterDifficulty {
  if (monsterXpTotal <= 0) return 'trivial';
  if (monsterXpTotal < budget.easy) return 'trivial';
  if (monsterXpTotal < budget.standard) return 'easy';
  if (monsterXpTotal <= budget.hard) return 'standard';
  if (monsterXpTotal <= budget.hard * 1.5) return 'hard';
  return 'deadly';
}

export const DIFFICULTY_COLORS: Record<EncounterDifficulty, string> = {
  trivial: '#888',
  easy: '#5bbd72',
  standard: '#d4a017',
  hard: '#d97706',
  deadly: '#e05252',
};

export const DIFFICULTY_LABELS: Record<EncounterDifficulty, string> = {
  trivial: 'Trivial',
  easy: 'Easy',
  standard: 'Standard',
  hard: 'Hard',
  deadly: 'Deadly',
};
