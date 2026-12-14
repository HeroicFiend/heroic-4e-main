/**
 * Spellbook and preparation logic.
 *
 * Spellbook classes (Wizard, Mage, Bladesinger, Witch, Sha'ir) learn more
 * powers than they can prepare. Tracks learned vs prepared state.
 *
 * Rules:
 * - Wizards learn 2 daily powers per daily slot level, prepare 1 per slot
 * - Utility powers: learn 1 per slot level, prepare 1
 * - Preparation refreshes on extended rest
 * - Cannot prepare a power not in the spellbook
 * - Witch has familiar-based swap rules
 * - Sha'ir has genie-based preparation
 */

import type { SpellbookState, ValidationIssue } from './types.js';
import { SPELLBOOK_CLASSES, POWER_SLOT_LEVELS } from './constants.js';

/** Check if a class uses the spellbook system. */
export function isSpellbookClass(className: string): boolean {
  return SPELLBOOK_CLASSES.has(className);
}

/** Create initial spellbook state. */
export function createSpellbookState(): SpellbookState {
  return {
    learnedPowers: [],
    preparedPowers: [],
    maxPrepared: {},
    refreshOn: 'extended-rest',
  };
}

export interface SpellbookCapacity {
  /** Total daily powers that can be in the spellbook. */
  dailyLearned: number;
  /** Daily powers that can be prepared at once. */
  dailyPrepared: number;
  /** Total utility powers that can be in the spellbook. */
  utilityLearned: number;
  /** Utility powers that can be prepared at once. */
  utilityPrepared: number;
}

/**
 * Get spellbook capacity for a given level and class.
 *
 * Standard Wizard rules:
 * - Daily: learn 2 per daily slot level, prepare = number of daily slots
 * - Utility: learn 1 per utility slot level, prepare = number of utility slots
 */
export function getSpellbookCapacity(level: number, className: string): SpellbookCapacity {
  const dailySlots = POWER_SLOT_LEVELS['Daily'].filter(l => l <= level).length;
  const utilitySlots = POWER_SLOT_LEVELS['Utility'].filter(l => l <= level).length;

  // Wizards learn 2 daily powers per daily slot level
  const dailyLearned = dailySlots * 2;
  const dailyPrepared = dailySlots;

  // Utility: 1 learned and 1 prepared per slot
  // (Wizards don't get extra utility choices in spellbook by default)
  const utilityLearned = utilitySlots;
  const utilityPrepared = utilitySlots;

  return { dailyLearned, dailyPrepared, utilityLearned, utilityPrepared };
}

/**
 * Validate spellbook preparation.
 */
export function validatePreparation(
  state: SpellbookState,
  level: number,
  className: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const capacity = getSpellbookCapacity(level, className);

  // Check: all prepared powers must be in the spellbook
  const learnedSet = new Set(state.learnedPowers);
  for (const prepId of state.preparedPowers) {
    if (!learnedSet.has(prepId)) {
      issues.push({
        id: `spellbook-prep-not-learned-${prepId}`,
        severity: 'error',
        category: 'powers',
        message: 'Prepared power is not in spellbook',
        detail: 'You can only prepare powers that are in your spellbook. Learn this power first.',
        step: 'powers',
        overridable: false,
      });
    }
  }

  // Check: not too many prepared
  if (state.preparedPowers.length > capacity.dailyPrepared + capacity.utilityPrepared) {
    issues.push({
      id: 'spellbook-over-prepared',
      severity: 'error',
      category: 'powers',
      message: `Too many powers prepared (${state.preparedPowers.length} > ${capacity.dailyPrepared + capacity.utilityPrepared})`,
      step: 'powers',
      overridable: false,
    });
  }

  // Check: not too many learned
  const totalLearnedCapacity = capacity.dailyLearned + capacity.utilityLearned;
  if (state.learnedPowers.length > totalLearnedCapacity) {
    issues.push({
      id: 'spellbook-over-learned',
      severity: 'warning',
      category: 'powers',
      message: `More powers in spellbook than expected (${state.learnedPowers.length} > ${totalLearnedCapacity})`,
      detail: 'This may be correct if you have gained extra spellbook entries from rituals or class features.',
      step: 'powers',
      overridable: true,
    });
  }

  return issues;
}

/** Witch-specific: get familiar swap rules. */
export function getWitchSwapRules(): {
  familiarSwapAllowed: boolean;
  swapRules: string;
} {
  return {
    familiarSwapAllowed: true,
    swapRules: 'At each extended rest, you can replace one of your prepared daily attack powers with a different daily attack power of the same level or lower from your familiar\'s list. Your familiar can also swap one utility power similarly.',
  };
}
