/**
 * Handler for <modify> rule nodes.
 *
 * Modify nodes change an existing rule, power, or property.
 *
 * Examples:
 *   {name: "Diplomacy", type: "Skill Training", Field: "UniversalClassSkill", value: "true"}
 *   {name: "Second Wind", field: "Improved Second Wind", value: "...description..."}
 *   {name: "Battleaxe", type: "Weapon", Field: "Properties", list-addition: "High Crit"}
 *   {Field: "Usage", value: "Encounter"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, ModifyEffect, SkippedEffect } from '../types.js';
import { checkRequires } from '../requires-checker.js';

export function handleModify(
  node: RuleNode,
  ctx: CharacterEvalContext,
): ModifyEffect | SkippedEffect {
  const { name, type, Field, field, value, 'list-addition': listAddition, requires, Requires } = node.attrs;
  const selectTarget = node.attrs['select'];
  const wearing = node.attrs['wearing'];
  const dieIncrease = node.attrs['die-increase'];
  const requiresExpr = requires || Requires; // Data uses both cases (8,964 use uppercase)

  const fieldName = (Field || field || '').trim(); // Some fields have leading spaces in data
  if (!fieldName && !value && !listAddition && !dieIncrease) {
    return { type: 'skipped', reason: 'modify missing field/value', node };
  }

  if (requiresExpr && !checkRequires(requiresExpr, ctx)) {
    return { type: 'skipped', reason: `modify requires not met: ${requiresExpr}`, node };
  }

  return {
    type: 'modify',
    targetName: name || '',
    targetType: type || undefined,
    field: fieldName || '',
    value: value || '',
    listAddition: listAddition || undefined,
    selectTarget: selectTarget || undefined,
    wearing: wearing || undefined,
    dieIncrease: dieIncrease || undefined,
  };
}
