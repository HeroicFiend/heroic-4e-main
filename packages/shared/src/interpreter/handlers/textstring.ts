/**
 * Handler for <textstring> rule nodes.
 *
 * Stores key-value text properties on the character context.
 *
 * Examples:
 *   {name: "Average Height", value: "5' 6\"-6'2\""}
 *   {name: "Size", value: "Medium"}
 *   {name: "_CLASSNAME", value: "ID_FMP_CLASS_3"}
 */

import type { RuleNode } from '../../types.js';
import type { CharacterEvalContext, TextEffect, SkippedEffect } from '../types.js';
import { checkRequires, checkWearing } from '../requires-checker.js';

export function handleTextstring(
  node: RuleNode,
  ctx: CharacterEvalContext,
): TextEffect | SkippedEffect {
  const { name, value, requires, condition, wearing } = node.attrs;

  if (!name || value === undefined) {
    return { type: 'skipped', reason: 'textstring missing name or value', node };
  }

  // Check requirements (9 textstrings in production have requires conditions)
  if (requires && !checkRequires(requires, ctx)) {
    return { type: 'skipped', reason: `textstring requires not met: ${requires}`, node };
  }

  // Check wearing condition (1 textstring in production)
  if (wearing) {
    if (!checkWearing(wearing, ctx)) {
      return { type: 'skipped', reason: `textstring wearing not met: ${wearing}`, node };
    }
  }

  return {
    type: 'text',
    key: name,
    value,
    condition: condition || undefined,
  };
}
