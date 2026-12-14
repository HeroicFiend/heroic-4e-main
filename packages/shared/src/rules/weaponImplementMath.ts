/**
 * Weapon vs implement attack/damage math.
 *
 * Critical separation: weapon proficiency bonus applies ONLY to weapon attacks.
 * Implement attacks do NOT gain weapon proficiency bonus even if the implement
 * is also a weapon (e.g., a weapon used as a ki focus). Being proficient with
 * a weapon-implement does NOT mean weapon prof bonus applies to implement attacks.
 *
 * Ki focuses have special behavior: they can be used as both weapon and implement,
 * and the enhancement bonus applies to both attack types.
 *
 * Superior implements require a training feat. Multiple implements don't stack
 * enhancement bonuses (take highest).
 */

import type { TypedBonus, ResolvedBonuses } from './types.js';
import { resolveTypedBonuses } from './bonusStacking.js';
import { modifier, halfLevel } from './abilities.js';

export interface AttackBonusInputs {
  /** Whether this is a weapon or implement attack. */
  attackType: 'weapon' | 'implement';
  /** The relevant ability modifier for the attack. */
  abilityScore: number;
  /** Character level. */
  level: number;
  /** Weapon proficiency bonus — only applies if attackType='weapon'. */
  proficiencyBonus: number;
  /** Enhancement bonus from the weapon/implement. */
  enhancementBonus: number;
  /** All other typed bonuses (feat, power, item, etc.). */
  miscBonuses?: TypedBonus[];
  /** Ki focus special rules: if true, enhancement applies to implement attacks too. */
  isKiFocus?: boolean;
}

export interface AttackBonusResult {
  total: number;
  breakdown: TypedBonus[];
  /** Warnings about bonus application (e.g., prof bonus not applying). */
  warnings: string[];
}

/**
 * Calculate total attack bonus with proper weapon/implement separation.
 */
export function calculateAttackBonus(inputs: AttackBonusInputs): AttackBonusResult {
  const {
    attackType, abilityScore, level, proficiencyBonus, enhancementBonus,
    miscBonuses = [], isKiFocus = false,
  } = inputs;

  const allBonuses: TypedBonus[] = [];
  const warnings: string[] = [];

  // Half-level (always applies, untyped)
  const hl = halfLevel(level);
  allBonuses.push({ value: hl, type: 'untyped', source: 'Half-level', conditional: null });

  // Ability modifier (always applies, untyped)
  const abilityMod = modifier(abilityScore);
  allBonuses.push({ value: abilityMod, type: 'untyped', source: 'Ability modifier', conditional: null });

  // Proficiency bonus — WEAPON ONLY
  if (attackType === 'weapon' && proficiencyBonus > 0) {
    allBonuses.push({
      value: proficiencyBonus,
      type: 'proficiency',
      source: 'Weapon proficiency',
      conditional: null,
    });
  } else if (attackType === 'implement' && proficiencyBonus > 0) {
    warnings.push('Weapon proficiency bonus does not apply to implement attacks');
  }

  // Enhancement bonus (from weapon or implement)
  if (enhancementBonus > 0) {
    allBonuses.push({
      value: enhancementBonus,
      type: 'enhancement',
      source: attackType === 'weapon' ? 'Weapon enhancement' : 'Implement enhancement',
      conditional: null,
    });
  }

  // Misc bonuses
  allBonuses.push(...miscBonuses);

  const resolved = resolveTypedBonuses(allBonuses);

  return {
    total: resolved.total,
    breakdown: resolved.active,
    warnings,
  };
}

export interface DamageBonusInputs {
  attackType: 'weapon' | 'implement';
  abilityScore: number;
  enhancementBonus: number;
  miscBonuses?: TypedBonus[];
}

/**
 * Calculate damage bonus (does NOT include dice — just flat modifiers).
 */
export function calculateDamageBonus(inputs: DamageBonusInputs): {
  total: number;
  breakdown: TypedBonus[];
} {
  const { abilityScore, enhancementBonus, miscBonuses = [] } = inputs;

  const allBonuses: TypedBonus[] = [];

  const abilityMod = modifier(abilityScore);
  if (abilityMod !== 0) {
    allBonuses.push({ value: abilityMod, type: 'untyped', source: 'Ability modifier', conditional: null });
  }

  if (enhancementBonus > 0) {
    allBonuses.push({
      value: enhancementBonus,
      type: 'enhancement',
      source: 'Enhancement',
      conditional: null,
    });
  }

  allBonuses.push(...miscBonuses);

  const resolved = resolveTypedBonuses(allBonuses);
  return { total: resolved.total, breakdown: resolved.active };
}

/**
 * Resolve which enhancement bonus applies when multiple implements are equipped.
 * 4e rule: enhancement bonuses don't stack — take the highest.
 */
export function resolveImplementEnhancement(
  equippedImplements: Array<{ name: string; enhancementBonus: number; isKiFocus: boolean }>,
): { effectiveBonus: number; source: string; explanation: string } {
  if (equippedImplements.length === 0) {
    return { effectiveBonus: 0, source: 'None', explanation: 'No implement equipped' };
  }

  // Sort by enhancement descending
  const sorted = [...equippedImplements].sort((a, b) => b.enhancementBonus - a.enhancementBonus);
  const best = sorted[0];

  let explanation = `+${best.enhancementBonus} from ${best.name}`;
  if (sorted.length > 1) {
    const suppressed = sorted.slice(1).map(i => `${i.name} (+${i.enhancementBonus})`);
    explanation += ` — suppresses ${suppressed.join(', ')} (enhancement bonuses don't stack)`;
  }

  return {
    effectiveBonus: best.enhancementBonus,
    source: best.name,
    explanation,
  };
}
