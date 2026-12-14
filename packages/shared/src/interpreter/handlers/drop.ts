/**
 * Handler for <drop> rule nodes.
 *
 * Drop nodes remove/exclude prior grants or selection options.
 *
 * Examples:
 *   {select: "Human Bonus At-Will"}
 *   {name: "ID_FMP_RACIAL_TRAIT_1139", type: "Racial Trait"}
 *   {name: "ID_FMP_CLASS_FEATURE_395", type: "Class Feature"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, DropEffect, SkippedEffect } from '../types.js';
import { checkRequires } from '../requires-checker.js';

export function handleDrop(
  node: RuleNode,
  ctx: CharacterEvalContext,
): DropEffect | SkippedEffect {
  const { name, type, select, requires } = node.attrs;

  if (!name && !select) {
    return { type: 'skipped', reason: 'drop missing name and select', node };
  }

  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `drop requires not met: ${requires}`, node };
  }

  return {
    type: 'drop',
    targetName: name || undefined,
    targetType: type || undefined,
    selectId: select || undefined,
  };
}
