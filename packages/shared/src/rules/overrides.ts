/**
 * Override system for acknowledged rule breaks.
 *
 * Four builder modes:
 * - Basic (Guided): strict rules, no overrides
 * - Advanced: strict rules, overrides available
 * - Essentials: strict rules, essentials classes only
 * - Override: all rules enforced but every overridable issue can be acknowledged
 *
 * Three-layer separation (never mixed):
 * 1. Legal: hard rules only (errors)
 * 2. Recommended: soft suggestions (info)
 * 3. Overridden: acknowledged breaks (downgraded from error to warning)
 */

import type { ValidationIssue, OverrideEntry } from './types.js';

/**
 * Apply overrides to a set of validation issues.
 *
 * - Overridable errors with an acknowledged override → downgraded to warning
 * - Non-overridable errors → stay as errors (can't be overridden)
 * - Warnings and info → unchanged
 */
export function applyOverrides(
  issues: ValidationIssue[],
  overrides: OverrideEntry[],
): (ValidationIssue & { overridden?: boolean })[] {
  const overrideMap = new Map(
    overrides.filter(o => o.acknowledged).map(o => [o.issueId, o])
  );

  return issues.map(issue => {
    const override = overrideMap.get(issue.id);

    if (override && issue.overridable && issue.severity === 'error') {
      return {
        ...issue,
        severity: 'warning' as const,
        message: `[OVERRIDDEN] ${issue.message}`,
        detail: issue.detail
          ? `${issue.detail}\n\nOverride reason: ${override.reason || 'User acknowledged'}`
          : `Override reason: ${override.reason || 'User acknowledged'}`,
        overridden: true,
      };
    }

    return { ...issue, overridden: false };
  });
}

/**
 * Get a summary of override status.
 */
export function getOverrideSummary(
  issues: ValidationIssue[],
  overrides: OverrideEntry[],
): {
  totalErrors: number;
  overriddenErrors: number;
  remainingErrors: number;
  warnings: number;
  overriddenDetails: string[];
} {
  const applied = applyOverrides(issues, overrides);

  const overriddenItems = applied.filter(i => i.overridden);
  const remainingErrors = applied.filter(i => i.severity === 'error').length;
  const warnings = applied.filter(i => i.severity === 'warning').length;

  return {
    totalErrors: issues.filter(i => i.severity === 'error').length,
    overriddenErrors: overriddenItems.length,
    remainingErrors,
    warnings,
    overriddenDetails: overriddenItems.map(i => i.message.replace('[OVERRIDDEN] ', '')),
  };
}

/**
 * Check if a build is "complete" (no unresolved errors).
 * Overridden errors don't count as blockers.
 */
export function isBuildComplete(
  issues: ValidationIssue[],
  overrides: OverrideEntry[],
): boolean {
  const applied = applyOverrides(issues, overrides);
  return applied.every(i => i.severity !== 'error');
}

/**
 * Get all overridable issues that haven't been overridden yet.
 * Useful for showing "you can override these" in the UI.
 */
export function getOverridableIssues(
  issues: ValidationIssue[],
  overrides: OverrideEntry[],
): ValidationIssue[] {
  const overriddenIds = new Set(
    overrides.filter(o => o.acknowledged).map(o => o.issueId)
  );

  return issues.filter(
    i => i.overridable && i.severity === 'error' && !overriddenIds.has(i.id)
  );
}

/** Create an override entry. */
export function createOverride(issueId: string, reason?: string): OverrideEntry {
  return { issueId, acknowledged: true, reason };
}
