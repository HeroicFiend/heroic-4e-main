/**
 * Choice package system for future-impact subclass decisions.
 *
 * Some early choices change later power lists, feat access, utilities,
 * paths, or resource systems. Examples:
 * - Warlock Pacts (Infernal, Star, Fey, Dark)
 * - Warpriest Domains (Storm, Sun, etc.)
 * - Invoker Covenants
 * - Vestige Warlock active vestige state
 * - Ranger Fighting Style sub-options
 * - Sorcerer Spell Source
 *
 * These dependencies are stored structurally, not inferred loosely.
 */

import type {
  ChoicePackage, ChoiceOption, FutureImpact, GrantEffect,
  ReplacementEffect, ValidationIssue,
} from './types.js';

/** Create an empty choice package. */
export function createChoicePackage(
  id: string,
  name: string,
  options: ChoiceOption[],
): ChoicePackage {
  // Derive future impacts from options
  const futureImpacts: FutureImpact[] = [];
  for (const opt of options) {
    futureImpacts.push(...opt.futureUnlocks);
  }

  return {
    id,
    name,
    chosenOption: null,
    options,
    futureImpacts,
  };
}

/** Select an option within a choice package. */
export function selectChoiceOption(
  pkg: ChoicePackage,
  optionId: string,
): ChoicePackage {
  return { ...pkg, chosenOption: optionId };
}

/** Clear a choice package selection. */
export function clearChoiceOption(pkg: ChoicePackage): ChoicePackage {
  return { ...pkg, chosenOption: null };
}

/** Get the currently selected option details, if any. */
export function getSelectedOption(pkg: ChoicePackage): ChoiceOption | null {
  if (!pkg.chosenOption) return null;
  return pkg.options.find(o => o.id === pkg.chosenOption) ?? null;
}

/**
 * Resolve all effects from selected choice packages.
 */
export function resolveChoiceImpacts(packages: ChoicePackage[]): {
  grantedFeatures: GrantEffect[];
  replacedFeatures: ReplacementEffect[];
  futureImpactPreview: FutureImpact[];
} {
  const granted: GrantEffect[] = [];
  const replaced: ReplacementEffect[] = [];
  const future: FutureImpact[] = [];

  for (const pkg of packages) {
    const selected = getSelectedOption(pkg);
    if (!selected) continue;

    granted.push(...selected.grants);
    replaced.push(...selected.replaces);
    future.push(...selected.futureUnlocks);
  }

  return {
    grantedFeatures: granted,
    replacedFeatures: replaced,
    futureImpactPreview: future,
  };
}

/**
 * Get future impacts filtered by level (what's coming at this level or later).
 */
export function getFutureImpactsFromLevel(
  packages: ChoicePackage[],
  currentLevel: number,
): FutureImpact[] {
  const impacts: FutureImpact[] = [];

  for (const pkg of packages) {
    const selected = getSelectedOption(pkg);
    if (!selected) continue;

    for (const impact of selected.futureUnlocks) {
      if (impact.level == null || impact.level > currentLevel) {
        impacts.push(impact);
      }
    }
  }

  return impacts;
}

/**
 * Validate choice package consistency with current selections.
 */
export function validateChoiceConsistency(
  packages: ChoicePackage[],
  selectedPowerIds: string[],
  selectedFeatNames: string[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const pkg of packages) {
    // Warn if a choice package is unresolved
    if (!pkg.chosenOption && pkg.options.length > 0) {
      issues.push({
        id: `choice-unresolved-${pkg.id}`,
        severity: 'warning',
        category: 'identity',
        message: `${pkg.name} not yet chosen`,
        detail: `Choosing your ${pkg.name} affects which powers, feats, and paths are available to you. Select an option to see the full list.`,
        step: 'class',
        overridable: false,
      });
    }
  }

  return issues;
}

/**
 * Get all unresolved choice packages (choices that haven't been made yet).
 */
export function getUnresolvedPackages(packages: ChoicePackage[]): ChoicePackage[] {
  return packages.filter(p => p.chosenOption === null && p.options.length > 0);
}
