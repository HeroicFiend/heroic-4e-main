/**
 * Value expression parser for statadd `value` attributes.
 *
 * Handles all patterns found in the XML data (274+ entries):
 *   "+6"                      → literal 6
 *   "+Human Defense Bonuses"  → stat reference (lookup accumulated value)
 *   "+ABILITYMOD(str)"        → ability modifier: floor((score - 10) / 2)
 *   "+Constitution"           → raw ability score
 *   "+HALF-LEVEL"             → floor(level / 2)
 *   "+LEVEL"                  → character level
 *   "+_LEVEL-ONE-HPS"         → stat reference (internal variable)
 *   "+Charisma modifier"      → ability modifier (text form, 274 entries)
 *   "+constition modifier"    → ability modifier (typo in data, 1 entry)
 *   "+HALFMOD(Charisma)"      → floor(ability_mod / 2) (3 entries)
 *   "+MINONEMOD(Constitution)" → max(1, ability_mod) (2 entries)
 *   "+HALF-CON"               → floor(Con score / 2) (1 entry — pet HP)
 *   "Initiative Misc"         → stat reference (no + prefix)
 */

import type { ValueExpression, CharacterEvalContext } from './types.js';

const ABILITY_NAMES: Record<string, string> = {
  str: 'Str', strength: 'Str',
  dex: 'Dex', dexterity: 'Dex',
  con: 'Con', constitution: 'Con',
  int: 'Int', intelligence: 'Int',
  wis: 'Wis', wisdom: 'Wis',
  cha: 'Cha', charisma: 'Cha',
  // Typo in data (ID_FMP_CLASS_FEATURE_2759 Stalwart Assault)
  constition: 'Con',
};

const ABILITY_FULL_NAMES = new Set([
  'Strength', 'Dexterity', 'Constitution',
  'Intelligence', 'Wisdom', 'Charisma',
]);

/**
 * Parse a statadd `value` attribute into a ValueExpression.
 */
export function parseValueExpression(raw: string): ValueExpression {
  const trimmed = raw.trim();
  // Strip leading + if present. Leading - is handled for literals already,
  // and for non-literals (e.g., -ABILITYMOD) the caller negates the result.
  const value = trimmed.startsWith('+') ? trimmed.slice(1)
    : trimmed.startsWith('-') && !/^-?\d+$/.test(trimmed) ? trimmed.slice(1)
    : trimmed;

  // Literal integer
  if (/^-?\d+$/.test(value)) {
    return { kind: 'literal', value: parseInt(value, 10) };
  }

  // ABILITYMOD(ability)
  const amodMatch = value.match(/^ABILITYMOD\((\w+)\)$/i);
  if (amodMatch) {
    const ability = ABILITY_NAMES[amodMatch[1].toLowerCase()];
    if (ability) return { kind: 'ability_mod', ability };
  }

  // HALFMOD(ability) — floor(ability_mod / 2)
  const halfmodMatch = value.match(/^HALFMOD\((\w+)\)$/i);
  if (halfmodMatch) {
    const ability = ABILITY_NAMES[halfmodMatch[1].toLowerCase()];
    if (ability) return { kind: 'half_ability_mod', ability };
  }

  // MINONEMOD(ability) — max(1, ability_mod)
  const minoneMatch = value.match(/^MINONEMOD\((\w+)\)$/i);
  if (minoneMatch) {
    const ability = ABILITY_NAMES[minoneMatch[1].toLowerCase()];
    if (ability) return { kind: 'min_one_mod', ability };
  }

  // HALF-LEVEL
  if (value === 'HALF-LEVEL') {
    return { kind: 'half_level' };
  }

  // Note: HALF-CON is NOT a function — it's a named stat defined by the Animal Companion
  // entry as: HALF-CON = ABILITYMOD(con) + 5. It resolves naturally as a stat_ref.

  // LEVEL
  if (value === 'LEVEL') {
    return { kind: 'level' };
  }

  // Raw ability score reference (e.g., "Constitution")
  if (ABILITY_FULL_NAMES.has(value)) {
    return { kind: 'ability_score', ability: ABILITY_NAMES[value.toLowerCase()]! };
  }

  // Text-form ability modifier: "Charisma modifier", "dexterity modifier", etc.
  const modMatch = value.match(/^(\w+)\s+modifier$/i);
  if (modMatch) {
    const ability = ABILITY_NAMES[modMatch[1].toLowerCase()];
    if (ability) return { kind: 'ability_mod', ability };
  }

  // Colon-prefixed value: "FeatName:+N" → extract the numeric part (1 rule: Vistani Foresight)
  const colonMatch = value.match(/^.+:([+-]?\d+)$/);
  if (colonMatch) {
    return { kind: 'literal', value: parseInt(colonMatch[1], 10) };
  }

  // Anything else: stat/variable reference (e.g., "Human Defense Bonuses", "_LEVEL-ONE-HPS")
  return { kind: 'stat_ref', statName: value };
}

/**
 * Resolve a ValueExpression to a numeric value given the current context.
 */
export function resolveValue(expr: ValueExpression, ctx: CharacterEvalContext): number {
  switch (expr.kind) {
    case 'literal':
      return expr.value;

    case 'stat_ref':
      // Floor at the point of use: hybrid half-values leave fractional stats
      // (_PER-LEVEL-HPS = 5.5 for Fighter|Executioner) and 4e rounds down
      // each time the value is applied — CB adds 5/level, not 5.5 summed
      // and floored once (parity corpus: Fighter_Assassin_21 HP +10 drift).
      return Math.floor(ctx.stats.get(expr.statName) ?? 0);

    case 'ability_mod': {
      const score = ctx.abilities[expr.ability as keyof typeof ctx.abilities] ?? 10;
      return Math.floor((score - 10) / 2);
    }

    case 'ability_score':
      return ctx.abilities[expr.ability as keyof typeof ctx.abilities] ?? 10;

    case 'half_ability_mod': {
      const score = ctx.abilities[expr.ability as keyof typeof ctx.abilities] ?? 10;
      return Math.floor(Math.floor((score - 10) / 2) / 2);
    }

    case 'min_one_mod': {
      const score = ctx.abilities[expr.ability as keyof typeof ctx.abilities] ?? 10;
      return Math.max(1, Math.floor((score - 10) / 2));
    }

    case 'half_level':
      return Math.floor(ctx.level / 2);

    case 'level':
      return ctx.level;
  }
}
