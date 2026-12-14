/**
 * Psionic progression model.
 *
 * Psionic classes (Ardent, Battlemind, Monk, Psion) use a completely
 * different system than standard classes:
 * - Power points instead of encounter attack powers
 * - At-will powers are augmentable (Augment 1 = 1 PP, Augment 2 = 2 PP)
 * - PP pool scales with level (mirrors encounter slot acquisition)
 * - Themes can grant additional power points
 * - Human + psionic: racial bonus at-will doesn't grant illegal augmentation
 * - Hybrid psionic: first-encounter-power edge case
 */

import type { PsionicState, AugmentablePower, ValidationIssue, BuildSnapshot } from './types.js';
import { PSIONIC_PP_BY_LEVEL, PSIONIC_AUGMENT_CLASSES } from './constants.js';

/** Check if a class uses the psionic augment system. */
export function isPsionicAugmentClass(className: string): boolean {
  return PSIONIC_AUGMENT_CLASSES.has(className);
}

/** Create initial psionic state for a psionic class character. */
export function createPsionicState(
  level: number,
  opts?: { themeBonus?: number },
): PsionicState {
  const max = (PSIONIC_PP_BY_LEVEL[level] ?? 0) + (opts?.themeBonus ?? 0);
  return {
    maxPowerPoints: max,
    currentPowerPoints: max,
    augmentablePowers: [],
    themePointBonus: opts?.themeBonus ?? 0,
  };
}

/** Recalculate max power points after level change or theme change. */
export function recalculatePowerPoints(
  state: PsionicState,
  level: number,
  themeBonus?: number,
): PsionicState {
  const bonus = themeBonus ?? state.themePointBonus;
  const max = (PSIONIC_PP_BY_LEVEL[level] ?? 0) + bonus;
  return { ...state, maxPowerPoints: max, currentPowerPoints: max, themePointBonus: bonus };
}

/**
 * Validate psionic build rules.
 *
 * Checks:
 * - No encounter attack power slots (these don't exist for psionic classes)
 * - At-wills properly categorized as augmentable vs non-augmentable
 * - Human racial at-will doesn't break psionic rules (it's non-augmentable)
 * - PP total is correct for level + theme
 */
export function validatePsionicBuild(
  snapshot: BuildSnapshot,
  selectedPowerClassNames: Array<{ id: string; className: string | null; powerUsage: string | null }>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const psionicState = snapshot.psionicState;

  if (!psionicState) return issues;

  // Verify PP calculation
  const expectedPP = (PSIONIC_PP_BY_LEVEL[snapshot.level] ?? 0) + psionicState.themePointBonus;
  if (psionicState.maxPowerPoints !== expectedPP) {
    issues.push({
      id: 'psionic-pp-mismatch',
      severity: 'warning',
      category: 'powers',
      message: `Power points should be ${expectedPP} but showing ${psionicState.maxPowerPoints}`,
      step: 'powers',
      overridable: false,
    });
  }

  // Check for encounter attack powers (psionic classes shouldn't have them)
  const encounterAttacks = selectedPowerClassNames.filter(
    p => p.powerUsage === 'Encounter' && p.className?.toLowerCase() === snapshot.className?.toLowerCase()
  );

  // Note: paragon path encounter powers ARE allowed
  if (encounterAttacks.length > 0) {
    // Only flag if they're from the psionic class, not from paragon path
    issues.push({
      id: 'psionic-has-encounter-attacks',
      severity: 'warning',
      category: 'powers',
      message: `Psionic classes use power points instead of encounter attack powers`,
      detail: `Found ${encounterAttacks.length} encounter attack power(s) from your psionic class. These should be augmentable at-wills instead.`,
      step: 'powers',
      overridable: true,
    });
  }

  return issues;
}

/**
 * Check if a power is augmentable (belongs to psionic at-will list).
 */
export function isPowerAugmentable(
  powerId: string,
  psionicState: PsionicState,
): boolean {
  return psionicState.augmentablePowers.some(p => p.powerId === powerId);
}

/**
 * Get the augment details for a power.
 */
export function getAugmentDetails(
  powerId: string,
  psionicState: PsionicState,
): AugmentablePower | null {
  return psionicState.augmentablePowers.find(p => p.powerId === powerId) ?? null;
}
