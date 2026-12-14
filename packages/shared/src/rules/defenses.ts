/**
 * Defense, HP, surge, and initiative calculations.
 *
 * Ported from packages/client/src/stores/builder.ts (lines 236-398).
 *
 * 4e Defense formulas:
 *   AC:        10 + half-level + abilityToAC + armorBonus + shield + item
 *   Fortitude: 10 + half-level + max(Str, Con) + class/race/item bonuses + neck
 *   Reflex:    10 + half-level + max(Dex, Int) + class/race/item bonuses + shield + neck
 *   Will:      10 + half-level + max(Wis, Cha) + class/race/item bonuses + neck
 *
 * Where abilityToAC = 0 for heavy armor, else max(Dex, Int) mod.
 */

import type { AbilityScores, DefenseKey, TypedBonus, ResolvedBonuses } from './types.js';
import { BASE_ARMOR_AC, SHIELD_AC_BONUS } from './constants.js';
import { modifier, halfLevel } from './abilities.js';
import { resolveTypedBonuses } from './bonusStacking.js';

// ── HP and Surges ──────────────────────────────────────────────

/** Calculate max HP. Formula: hpBase + Con score + hpPerLevel * (level - 1). */
export function calculateHP(
  hpBase: number,
  hpPerLevel: number,
  conScore: number,
  level: number,
): number {
  return hpBase + conScore + (hpPerLevel * (level - 1));
}

/** Bloodied value = floor(HP / 2). */
export function calculateBloodied(hp: number): number {
  return Math.floor(hp / 2);
}

/** Healing surges per day = surgeBase + Con modifier. */
export function calculateSurges(surgeBase: number, conMod: number): number {
  return surgeBase + conMod;
}

/** Surge value = floor(HP / 4). */
export function calculateSurgeValue(hp: number): number {
  return Math.floor(hp / 4);
}

// ── Initiative ─────────────────────────────────────────────────

/** Initiative = Dex modifier + half-level + misc bonuses.
 *  `abilitySubstituteMod` supports feats like Battle Intuition ("use your
 *  Wisdom modifier in place of your Dexterity modifier"): the substituted
 *  ability mod replaces Dex when it's better. Data encodes these as an
 *  ability-modifier write to the bare "Initiative" stat bucket. */
export function calculateInitiative(
  dexScore: number,
  level: number,
  miscBonuses?: TypedBonus[],
  abilitySubstituteMod?: number,
): number {
  const abilityPart = Math.max(modifier(dexScore), abilitySubstituteMod ?? Number.NEGATIVE_INFINITY);
  const base = abilityPart + halfLevel(level);
  if (!miscBonuses || miscBonuses.length === 0) return base;
  const resolved = resolveTypedBonuses(miscBonuses);
  return base + resolved.total;
}

// ── Armor Calculation ──────────────────────────────────────────

export interface ArmorCalcResult {
  baseAC: number;
  enhancement: number;
  heavy: boolean;
  label: string;
}

/**
 * Parse armor properties from item name to determine base AC, enhancement, and weight class.
 * Matches armor keywords (cloth, leather, hide, chain, scale, plate) and
 * extracts enhancement bonus from "+N" in the name.
 */
export function parseArmorCalc(armorName: string | null): ArmorCalcResult {
  if (!armorName) return { baseAC: 0, enhancement: 0, heavy: false, label: 'No armor' };

  const nameLower = armorName.toLowerCase();
  let baseAC = 0;
  let heavy = false;
  let label = armorName;

  for (const [keyword, info] of Object.entries(BASE_ARMOR_AC)) {
    if (nameLower.includes(keyword)) {
      baseAC = info.ac;
      heavy = info.heavy;
      break;
    }
  }

  // Extract enhancement bonus: "+1", "+2", etc.
  const enhMatch = armorName.match(/\+(\d)/);
  const enhancement = enhMatch ? parseInt(enhMatch[1], 10) : 0;

  return { baseAC, enhancement, heavy, label };
}

/**
 * Calculate neck item enhancement bonus (Fortitude, Reflex, Will).
 * Standard 4e formula: items lvl 1-5 = +1, 6-10 = +2, 11-15 = +3, etc.
 */
export function neckEnhancementByLevel(itemLevel: number | null): number {
  if (itemLevel == null || itemLevel < 1) return 0;
  return Math.floor((itemLevel - 1) / 5) + 1;
}

// ── Defense Calculation ────────────────────────────────────────

export interface DefenseInputs {
  abilities: AbilityScores;
  level: number;

  // Armor
  armorBaseAC: number;
  armorEnhancement: number;
  isHeavyArmor: boolean;

  // Shield
  shieldType: 'none' | 'light' | 'heavy';

  // Neck item
  neckItemLevel: number | null;

  // All typed bonuses for each defense from class, race, items, etc.
  // These go through the stacking engine.
  acBonuses?: TypedBonus[];
  fortBonuses?: TypedBonus[];
  refBonuses?: TypedBonus[];
  willBonuses?: TypedBonus[];

  // Optional override for AC formula (hybrid talents, class features).
  // If provided, this replaces the standard AC calculation.
  acFormulaOverride?: (inputs: DefenseInputs) => number;
}

export interface DefenseResult {
  value: number;
  breakdown: string;
}

export type DefenseResults = Record<DefenseKey, DefenseResult>;

/**
 * Calculate all four defenses with full breakdown.
 */
export function calculateDefenses(inputs: DefenseInputs): DefenseResults {
  const {
    abilities, level,
    armorBaseAC, armorEnhancement, isHeavyArmor,
    shieldType, neckItemLevel,
    acBonuses = [], fortBonuses = [], refBonuses = [], willBonuses = [],
    acFormulaOverride,
  } = inputs;

  const hl = halfLevel(level);
  const shieldBonus = SHIELD_AC_BONUS[shieldType] || 0;
  const neckBonus = neckEnhancementByLevel(neckItemLevel);

  // AC
  let acValue: number;
  let acBreakdown: string;

  if (acFormulaOverride) {
    acValue = acFormulaOverride(inputs);
    acBreakdown = `${acValue} (custom formula)`;
  } else {
    const abilityToAC = isHeavyArmor ? 0 : Math.max(modifier(abilities.Dex), modifier(abilities.Int));
    const armorTotal = armorBaseAC + armorEnhancement;
    const acTyped = resolveTypedBonuses(acBonuses);

    acValue = 10 + hl + abilityToAC + armorTotal + shieldBonus + acTyped.total;

    const parts = [`10 base`, `+${hl} half-level`];
    if (abilityToAC > 0) parts.push(`+${abilityToAC} ${isHeavyArmor ? '' : 'Dex/Int'}`);
    if (armorTotal > 0) parts.push(`+${armorTotal} armor`);
    if (shieldBonus > 0) parts.push(`+${shieldBonus} shield`);
    if (acTyped.total !== 0) parts.push(`+${acTyped.total} misc`);
    acBreakdown = parts.join(', ');
  }

  // Fortitude: 10 + hl + max(Str, Con) mod + bonuses + neck
  const fortAbility = Math.max(modifier(abilities.Str), modifier(abilities.Con));
  const fortTyped = resolveTypedBonuses(fortBonuses);
  const fortValue = 10 + hl + fortAbility + fortTyped.total + neckBonus;
  const fortBreakdown = buildNADBreakdown('Fort', hl, fortAbility, 'Str/Con', fortTyped, neckBonus, 0);

  // Reflex: 10 + hl + max(Dex, Int) mod + bonuses + shield + neck
  const refAbility = Math.max(modifier(abilities.Dex), modifier(abilities.Int));
  const refTyped = resolveTypedBonuses(refBonuses);
  const refValue = 10 + hl + refAbility + refTyped.total + shieldBonus + neckBonus;
  const refBreakdown = buildNADBreakdown('Ref', hl, refAbility, 'Dex/Int', refTyped, neckBonus, shieldBonus);

  // Will: 10 + hl + max(Wis, Cha) mod + bonuses + neck
  const willAbility = Math.max(modifier(abilities.Wis), modifier(abilities.Cha));
  const willTyped = resolveTypedBonuses(willBonuses);
  const willValue = 10 + hl + willAbility + willTyped.total + neckBonus;
  const willBreakdown = buildNADBreakdown('Will', hl, willAbility, 'Wis/Cha', willTyped, neckBonus, 0);

  return {
    AC:        { value: acValue, breakdown: acBreakdown },
    Fortitude: { value: fortValue, breakdown: fortBreakdown },
    Reflex:    { value: refValue, breakdown: refBreakdown },
    Will:      { value: willValue, breakdown: willBreakdown },
  };
}

/** Helper to build a non-AC defense breakdown string. */
function buildNADBreakdown(
  name: string,
  hl: number,
  abilityMod: number,
  abilityLabel: string,
  typed: ResolvedBonuses,
  neckBonus: number,
  shieldBonus: number,
): string {
  const parts = [`10 base`, `+${hl} half-level`, `+${abilityMod} ${abilityLabel}`];
  if (typed.total !== 0) parts.push(`+${typed.total} bonuses`);
  if (shieldBonus > 0) parts.push(`+${shieldBonus} shield`);
  if (neckBonus > 0) parts.push(`+${neckBonus} neck`);
  return parts.join(', ');
}

// Hybrid HP/Surge calculations are in hybrid.ts to avoid circular deps.
