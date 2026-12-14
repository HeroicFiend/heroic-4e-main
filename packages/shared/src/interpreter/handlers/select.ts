/**
 * Handler for <select> rule nodes.
 *
 * Select nodes represent player choices: pick N items from a category.
 *
 * Examples:
 *   {type: "Race Ability Bonus", number: "1", Category: "Strength|Wisdom"}
 *   {type: "Skill Training", number: "4", Category: "ID_FMP_CLASS_3"}
 *   {type: "Power", number: "2", Category: "$$CLASS,at-will,1"}
 *   {type: "Feat", number: "1", requires: "!Nonstandard Feats"}
 *   {type: "Build", number: "1", Category: "$$CLASS", optional: "true"}
 *   {type: "Paragon Path", number: "1", default: "[Default Paragon Path]", optional: "true"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, SelectionEffect, SkippedEffect } from '../types.js';
import { checkRequires } from '../requires-checker.js';

export function handleSelect(
  node: RuleNode,
  ctx: CharacterEvalContext,
): SelectionEffect | SkippedEffect {
  const { type, number, Category, category: categoryLower, optional, requires, Level, level: levelLower, name, Prepare, spellbook, existing } = node.attrs;
  const defaultChoice = node.attrs['default'];
  const autoGrant = node.attrs['grant'];
  const Category_ = Category || categoryLower; // Some entries use lowercase 'category'

  if (!type) {
    return { type: 'skipped', reason: 'select missing type', node };
  }

  // Check requirements
  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `select requires not met: ${requires}`, node };
  }

  // Check level gate (data uses both 'Level' and 'level')
  // Supports ranges like "1-21" (min-max) as well as single values
  const rawLevel = Level || levelLower;
  let levelReq: number | undefined;
  if (rawLevel) {
    const rangeMatch = rawLevel.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const minLvl = parseInt(rangeMatch[1], 10);
      const maxLvl = parseInt(rangeMatch[2], 10);
      if (ctx.level < minLvl || ctx.level > maxLvl) {
        return { type: 'skipped', reason: `select level range ${rawLevel}: character level ${ctx.level} out of range`, node };
      }
      levelReq = minLvl;
    } else {
      levelReq = parseInt(rawLevel, 10);
      if (levelReq !== undefined && !isNaN(levelReq) && ctx.level < levelReq) {
        return { type: 'skipped', reason: `select level req ${levelReq} > character level ${ctx.level}`, node };
      }
    }
  }

  // number="0" is CB's "this class/race makes NO such pick" idiom —
  // Thri-Kreen carries Language and Skill Bonus selects with number 0
  // (their languages and skill bonuses are fixed grants). Surfacing a
  // zero-count select handed Thri-Kreen a free +2-any-skill picker
  // (tracker a9YTR6kb).
  if (number !== undefined && parseInt(number, 10) === 0) {
    return { type: 'skipped', reason: 'select number=0 (no pick for this entry)', node };
  }

  return {
    type: 'selection',
    selectionType: type,
    name: name || undefined,
    count: parseInt(number || '1', 10),
    category: Category_ || undefined,
    optional: optional === 'true',
    levelReq,
    prepare: Prepare || undefined,
    spellbook: spellbook || undefined,
    existing: existing === 'true' || undefined,
    defaultChoice: defaultChoice || undefined,
    autoGrant: autoGrant || undefined,
  };
}
