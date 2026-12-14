/**
 * Handler for <replace> rule nodes.
 *
 * Replace nodes offer power swaps at specific levels (the replacement schedule)
 * or retraining opportunities.
 *
 * Examples:
 *   {name: "Power Encounter 13", requires: "!No Level 13 Encounter Power",
 *    powerswap: "$$CLASS,encounter,13"}
 *   {retrain: "true", optional: "true"}
 *   {name: "encounter swap", Level: "1", multiclass: "Encounter", optional: "true"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, ReplaceEffect, SkippedEffect } from '../types.js';
import { checkRequires } from '../requires-checker.js';

export function handleReplace(
  node: RuleNode,
  ctx: CharacterEvalContext,
): ReplaceEffect | SkippedEffect {
  const { name, Level, level: levelLower, optional, retrain, powerswap, multiclass, requires } = node.attrs;
  const powerReplace = node.attrs['power-replace'];

  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `replace requires not met: ${requires}`, node };
  }

  const levelReq = (Level || levelLower) ? parseInt(Level || levelLower, 10) : undefined;
  if (levelReq !== undefined && !isNaN(levelReq) && ctx.level < levelReq) {
    return { type: 'skipped', reason: `replace level req ${levelReq} > character level ${ctx.level}`, node };
  }

  return {
    type: 'replace',
    name: name || undefined,
    levelReq,
    optional: optional === 'true' || retrain === 'true',
    retrain: retrain === 'true',
    powerswap: powerswap || undefined,
    powerReplace: powerReplace || undefined,
    multiclass: multiclass || undefined,
  };
}
