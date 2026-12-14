/**
 * Handler for <grant> rule nodes.
 *
 * Grants add entries (traits, features, powers, proficiencies, flags)
 * to the character context. Grants can be level-gated.
 *
 * Examples:
 *   {name: "ID_INTERNAL_GRANTS_HUMAN", type: "Grants"}
 *   {name: "ID_FMP_POWER_7974", type: "Power", Level: "12"}
 *   {name: "ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)", type: "Proficiency"}
 *   {name: "ID_INTERNAL_INTERNAL_ESSENTIALS_CLASS", type: "Internal"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, GrantEffect, SkippedEffect } from '../types.js';
import { checkRequires } from '../requires-checker.js';

export function handleGrant(
  node: RuleNode,
  ctx: CharacterEvalContext,
): GrantEffect | SkippedEffect {
  const { name, type, Level, level: levelLower, requires } = node.attrs;

  if (!name) {
    return { type: 'skipped', reason: 'grant missing name', node };
  }

  // Check requirements (855 grants in production have requires conditions)
  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `grant requires not met: ${requires}`, node };
  }

  const levelReq = (Level || levelLower) ? parseInt(Level || levelLower, 10) : undefined;

  // Level-gated grants are skipped if character hasn't reached the required level
  if (levelReq !== undefined && !isNaN(levelReq) && ctx.level < levelReq) {
    return { type: 'skipped', reason: `grant level req ${levelReq} > character level ${ctx.level}`, node };
  }

  return {
    type: 'grant',
    targetId: name,
    targetType: type || 'unknown',
    levelReq,
  };
}
