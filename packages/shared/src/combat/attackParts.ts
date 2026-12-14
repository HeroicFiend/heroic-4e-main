/**
 * 0.8.351 (O-FLOW-UX — U-FLOW 1103 item 11's gap: "engine-only cards (item powers, companions) keep the one term").
 *
 * The parts an engine-only card's attack bonus was built from — the wielder's ability modifier and half level, the item's
 * printed number, its level, an enhancement the card adds — so the delve's Targets panel can open "+12 vs Reflex" into
 * its terms the way it does for a power on the sheet (`itemiseAttackTerms`, client). DISPLAY ONLY: the engine still rolls
 * `attack.bonus`; the parts are kept on the card only when they add up to it exactly, so a breakdown can never disagree
 * with the roll.
 */
import type { PowerDef } from './types.js';

export interface AttackPart { label: string; value: number }

const ABILITY_WORD: Record<string, 'str' | 'con' | 'dex' | 'int' | 'wis' | 'cha'> = {
  strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};

/** "The item's level + 3 vs. Reflex", "level + 2", "Item level + 3" (compileItemPower's ITEM_LEVEL_BONUS spelling). */
const ITEM_LEVEL = /^(?:(?:the|this)\s+)?(?:(?!your\b|wearer|wielder|user)[a-z]+(?:['’]s?|s)?\s+)?level\s*\+\s*(\d+)\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i;

/**
 * The parts of an item power's attack bonus, read from its attack line the way compileItemPower computes the number:
 * "Strength + 2 vs. AC" (ability modifier, half level, the printed +2), "your level + 4 vs. Will", "the item's level + 3
 * vs. Reflex", plus the "(apply a bonus to the attack roll equal to N)" annotation it folded in. Null when the line is a
 * bare printed number (one term is the whole story) or a spelling the compiler does not read.
 */
export function itemAttackParts(
  attackLine: string | null | undefined,
  itemLevel: number | null,
  ctx: { level: number; abilities: Record<string, number> },
  annotation = 0,
): AttackPart[] | null {
  const line = (attackLine ?? '').trim();
  if (!line) return null;
  const parts: AttackPart[] = [];
  const ability = /^(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)(?: modifier)?(?:\s*([+-])\s*(\d+))?\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i.exec(line);
  const yours = /^your level\s*([+-])\s*(\d+)\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i.exec(line);
  const own = itemLevel != null ? ITEM_LEVEL.exec(line) : null;
  if (ability) {
    const key = ABILITY_WORD[ability[1].toLowerCase()];
    const score = ctx.abilities[key];
    if (!Number.isFinite(score) || !Number.isFinite(ctx.level)) return null;
    parts.push({ label: `${ability[1][0].toUpperCase()}${ability[1].slice(1, 3).toLowerCase()} modifier`, value: Math.floor((score - 10) / 2) });
    parts.push({ label: 'half level', value: Math.floor(ctx.level / 2) });
    if (ability[3]) parts.push({ label: 'the card’s printed bonus', value: Number(ability[3]) * (ability[2] === '-' ? -1 : 1) });
  } else if (yours) {
    if (!Number.isFinite(ctx.level)) return null;
    parts.push({ label: 'your level', value: ctx.level });
    parts.push({ label: 'the card’s printed bonus', value: Number(yours[2]) * (yours[1] === '-' ? -1 : 1) });
  } else if (own && itemLevel != null) {
    parts.push({ label: `item level ${itemLevel}`, value: itemLevel });
    parts.push({ label: 'the card’s printed bonus', value: Number(own[1]) });
  } else if (!annotation) {
    return null;
  } else {
    const fixed = /^([+-]?\d+)\s+vs\.?\s+/i.exec(line);
    if (!fixed) return null;
    parts.push({ label: 'the card’s printed bonus', value: Number(fixed[1]) });
  }
  if (annotation) parts.push({ label: 'enhancement', value: annotation });
  return parts.filter(p => p.value !== 0);
}

/** Put the parts on the card's attack when they add up to its bonus (and say more than one number). */
export function withAttackParts(def: Pick<PowerDef, 'attack' | 'attackParts'>, parts: AttackPart[] | null | undefined): void {
  if (!def.attack || !parts || parts.length < 2) return;
  if (parts.reduce((t, p) => t + p.value, 0) !== def.attack.bonus) return;
  def.attackParts = parts.map(p => ({ ...p }));
}

/** A companion's "level + N" attack (a hired companion, a summoned beast's row): the level and the printed number. */
export function levelPlusParts(level: number, plus: number, levelLabel = 'level'): AttackPart[] {
  return [{ label: `${levelLabel} ${level}`, value: level }, { label: 'its printed bonus', value: plus }].filter(p => p.value !== 0);
}
