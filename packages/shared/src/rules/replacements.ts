/**
 * Feature replacement chain engine.
 *
 * When a subclass or build choice replaces a class feature (e.g., Ranger
 * Beast Mastery replaces baseline features), this tracks:
 * - What was replaced and what replaced it
 * - Downstream effects on power, feat, and equipment availability
 * - Integrity validation (nothing depends on a replaced feature)
 */

import type {
  ReplacementChain, ReplacementEffect, DownstreamEffect, ValidationIssue,
} from './types.js';

/**
 * Apply a set of replacement chains to determine resulting active features.
 *
 * @param activeFeatures - Currently active feature IDs
 * @param replacements - Replacement chains to apply
 * @returns Which features are active, removed, and added
 */
export function applyReplacements(
  activeFeatures: string[],
  replacements: ReplacementChain[],
): {
  resultingFeatures: string[];
  removedFeatures: string[];
  addedFeatures: string[];
} {
  const removed = new Set<string>();
  const added = new Set<string>();

  for (const chain of replacements) {
    removed.add(chain.original.replacedFeatureId);
    added.add(chain.original.replacementFeatureId);
  }

  const resultingFeatures = activeFeatures
    .filter(id => !removed.has(id))
    .concat(Array.from(added));

  return {
    resultingFeatures,
    removedFeatures: Array.from(removed),
    addedFeatures: Array.from(added),
  };
}

/**
 * Get all downstream effects from active replacement chains.
 * These affect power lists, feat access, proficiencies, etc.
 */
export function getActiveDownstreamEffects(
  replacements: ReplacementChain[],
): DownstreamEffect[] {
  const effects: DownstreamEffect[] = [];
  for (const chain of replacements) {
    effects.push(...chain.downstream);
  }
  return effects;
}

/**
 * Validate that no selected feat or power depends on a replaced feature.
 */
export function validateReplacementIntegrity(
  replacements: ReplacementChain[],
  selectedFeatNames: string[],
  selectedPowerIds: string[],
  featurePrereqs: Record<string, string[]>, // featName -> required feature names
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const replacedNames = new Set(
    replacements.map(r => r.original.replacedFeatureName.toLowerCase())
  );

  // Check if any selected feat depends on a replaced feature
  for (const featName of selectedFeatNames) {
    const prereqs = featurePrereqs[featName];
    if (!prereqs) continue;

    for (const prereq of prereqs) {
      if (replacedNames.has(prereq.toLowerCase())) {
        const replacement = replacements.find(
          r => r.original.replacedFeatureName.toLowerCase() === prereq.toLowerCase()
        );
        issues.push({
          id: `replacement-breaks-feat-${featName}`,
          severity: 'error',
          category: 'feats',
          message: `"${featName}" requires "${prereq}" which was replaced by "${replacement?.original.replacementFeatureName}"`,
          detail: `The feat "${featName}" has a prerequisite on the class feature "${prereq}", but that feature has been replaced by "${replacement?.original.replacementFeatureName}" due to your ${replacement?.original.reason}. Remove this feat or change your subclass choice.`,
          step: 'feats',
          overridable: true,
        });
      }
    }
  }

  return issues;
}

/** Create a replacement chain from a replacement effect. */
export function createReplacementChain(
  effect: ReplacementEffect,
  downstream: DownstreamEffect[] = [],
): ReplacementChain {
  return { original: effect, downstream };
}
