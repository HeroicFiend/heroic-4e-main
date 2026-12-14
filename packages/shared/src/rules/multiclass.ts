/**
 * Multiclass dependency graph engine.
 *
 * Models multiclassing as a chain of dependencies:
 * 1. Entry feat → grants skill training, 1/encounter power use, implement prof
 * 2. Novice Power → swap 1 encounter power for MC class encounter (equal level or lower)
 * 3. Acolyte Power → swap 1 utility power
 * 4. Adept Power → swap 1 daily power
 * 5. MC grants access to MC class feats, paragon paths, epic destinies
 * 6. Only ONE MC target unless Versatile Master (Bard)
 */

import type {
  MulticlassState, MulticlassEntry, PowerSwap, ValidationIssue,
} from './types.js';

const VERSATILE_OVERRIDE_NAMES = new Set([
  'Versatile Master',
  'Pact Initiate',
]);

/** Create an empty multiclass state. */
export function createEmptyMulticlassState(primaryClass: string): MulticlassState {
  return {
    primaryClass,
    entries: [],
    hasVersatileMaster: false,
    powerSwapChain: { novice: false, acolyte: false, adept: false },
    swappedPowers: [],
  };
}

/**
 * Check if a new multiclass target can be added.
 * Only 1 MC target allowed unless Versatile Master is active.
 */
export function canAddMulticlassTarget(
  state: MulticlassState,
  targetClass: string,
): { allowed: boolean; reason?: string } {
  // Can't MC into your own primary class
  if (targetClass.toLowerCase() === state.primaryClass.toLowerCase()) {
    return { allowed: false, reason: `Cannot multiclass into your primary class (${state.primaryClass})` };
  }

  // Can't MC into a class you're already MC'd into
  if (state.entries.some(e => e.targetClass.toLowerCase() === targetClass.toLowerCase())) {
    return { allowed: false, reason: `Already multiclassed into ${targetClass}` };
  }

  // Only 1 MC target without Versatile Master
  if (state.entries.length >= 1 && !state.hasVersatileMaster) {
    return {
      allowed: false,
      reason: `Only one multiclass target allowed. Take Versatile Master to multiclass into additional classes.`,
    };
  }

  return { allowed: true };
}

/**
 * Add a multiclass entry to the state.
 */
export function addMulticlassEntry(
  state: MulticlassState,
  entry: MulticlassEntry,
): MulticlassState {
  return {
    ...state,
    entries: [...state.entries, entry],
  };
}

/**
 * Remove a multiclass entry. Fails if downstream dependencies exist.
 */
export function removeMulticlassEntry(
  state: MulticlassState,
  entryFeatId: string,
): { newState: MulticlassState; blocked: boolean; reason?: string } {
  const entry = state.entries.find(e => e.entryFeatId === entryFeatId);
  if (!entry) return { newState: state, blocked: false };

  // Check if any power swaps depend on this MC target
  const dependentSwaps = state.swappedPowers.filter(
    s => s.replacementClass.toLowerCase() === entry.targetClass.toLowerCase()
  );
  if (dependentSwaps.length > 0) {
    return {
      newState: state,
      blocked: true,
      reason: `Cannot remove ${entry.entryFeatName}: ${dependentSwaps.length} power swap(s) depend on multiclass into ${entry.targetClass}. Remove the swapped powers first.`,
    };
  }

  // Check if power swap feats reference this class
  // (Novice/Acolyte/Adept are class-agnostic, but the swaps reference specific classes)
  return {
    newState: {
      ...state,
      entries: state.entries.filter(e => e.entryFeatId !== entryFeatId),
    },
    blocked: false,
  };
}

/**
 * Get available power swap types based on which swap feats are taken.
 */
export function getAvailablePowerSwaps(state: MulticlassState): {
  encounter: boolean;
  utility: boolean;
  daily: boolean;
} {
  return {
    encounter: state.powerSwapChain.novice,
    utility: state.powerSwapChain.acolyte,
    daily: state.powerSwapChain.adept,
  };
}

/**
 * Check if a cross-class power can be selected for a power swap.
 * The replacement power must be from the MC target class and
 * equal level or lower than the character's level.
 */
export function canSelectCrossClassPower(
  state: MulticlassState,
  swapType: 'encounter' | 'utility' | 'daily',
  targetClass: string,
  characterLevel: number,
  replacementPowerLevel: number,
): { allowed: boolean; reason?: string } {
  // Must have the relevant swap feat
  const swapAvailable = getAvailablePowerSwaps(state);
  const feastNeeded = swapType === 'encounter' ? 'Novice Power'
    : swapType === 'utility' ? 'Acolyte Power' : 'Adept Power';

  if (!swapAvailable[swapType]) {
    return { allowed: false, reason: `${feastNeeded} feat required to swap ${swapType} powers` };
  }

  // Must be MC'd into the target class
  if (!state.entries.some(e => e.targetClass.toLowerCase() === targetClass.toLowerCase())) {
    return { allowed: false, reason: `Not multiclassed into ${targetClass}` };
  }

  // Replacement must be equal level or lower
  if (replacementPowerLevel > characterLevel) {
    return {
      allowed: false,
      reason: `Replacement power level (${replacementPowerLevel}) exceeds character level (${characterLevel})`,
    };
  }

  // Check if a swap of this type already exists
  const existingSwap = state.swappedPowers.find(s => s.swapType === swapType);
  if (existingSwap) {
    // Can replace the existing swap, not add a second one
    // This is fine — the caller should handle removing the old swap
  }

  return { allowed: true };
}

/**
 * Get all classes accessible through multiclassing (for feat/path/destiny filtering).
 */
export function getMulticlassAccessibleClasses(state: MulticlassState): {
  classFeats: string[];
  paragonPaths: string[];
  epicDestinies: string[];
  implementProfs: string[];
} {
  const classFeats: string[] = [];
  const paragonPaths: string[] = [];
  const epicDestinies: string[] = [];
  const implementProfs: string[] = [];

  for (const entry of state.entries) {
    if (entry.grants.classFeatAccess) classFeats.push(entry.targetClass);
    if (entry.grants.paragonPathAccess) paragonPaths.push(entry.targetClass);
    if (entry.grants.epicDestinyAccess) epicDestinies.push(entry.targetClass);
    if (entry.grants.implementProficiency) {
      implementProfs.push(...entry.grants.implementProficiency);
    }
  }

  return { classFeats, paragonPaths, epicDestinies, implementProfs };
}

/**
 * Check if a feat name is a known "versatile master" override.
 */
export function isVersatileOverrideFeat(featName: string): boolean {
  return VERSATILE_OVERRIDE_NAMES.has(featName);
}

/**
 * Validate multiclass state for issues.
 */
export function validateMulticlass(state: MulticlassState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // Check for multiple MC targets without Versatile Master
  if (state.entries.length > 1 && !state.hasVersatileMaster) {
    issues.push({
      id: 'multiclass-too-many-targets',
      severity: 'error',
      category: 'multiclass',
      message: `Multiple multiclass targets without Versatile Master`,
      detail: `You are multiclassed into ${state.entries.map(e => e.targetClass).join(', ')} but only one multiclass target is allowed without the Versatile Master feat.`,
      step: 'feats',
      overridable: true,
    });
  }

  // Check for swap feats without entry feat
  if ((state.powerSwapChain.novice || state.powerSwapChain.acolyte || state.powerSwapChain.adept)
      && state.entries.length === 0) {
    issues.push({
      id: 'multiclass-swap-without-entry',
      severity: 'error',
      category: 'multiclass',
      message: 'Power swap feat without multiclass entry feat',
      detail: 'Novice/Acolyte/Adept Power feats require a multiclass entry feat.',
      step: 'feats',
      overridable: false,
    });
  }

  // Check for swapped powers referencing a class not MC'd into
  for (const swap of state.swappedPowers) {
    if (!state.entries.some(e => e.targetClass.toLowerCase() === swap.replacementClass.toLowerCase())) {
      issues.push({
        id: `multiclass-orphan-swap-${swap.swapType}`,
        severity: 'error',
        category: 'multiclass',
        message: `Swapped ${swap.swapType} power from ${swap.replacementClass} but not multiclassed into that class`,
        step: 'powers',
        overridable: false,
      });
    }
  }

  return issues;
}
