/**
 * The empty hand's weapon (0.8.318). An unarmed attack is an improvised one-handed melee weapon: 1d4 damage and no
 * proficiency bonus (PH p.215; the compendium's "Unarmed attack", ID_FMP_WEAPON_34, and "Unarmed attack (Large)",
 * 1d6). The offline Character Builder prints an "Unarmed" block on every weapon power with exactly those numbers
 * (tests/parity/files/CB_Gold_L1_Human_Fighter.dnd4e: Melee Basic Attack, Unarmed, +6 vs AC, 1d4+5). With no
 * weapon in hand the sheet's cards used to print no damage at all, and the delve rolled the 1d8 it guesses for a
 * weapon it cannot name.
 *
 * A feature that sets the unarmed die keeps its own: Bladed Fists and the Elemental Initiate write
 * `modify name="Unarmed attack" type="Weapon" Field="Damage" value="1d6"`, read here. Their +2 proficiency is a
 * statadd bucket ("Unarmed group:attack", "Unarmed attack:attack") the context's group and name let through. A
 * monk's Monk Unarmed Strike is a weapon row of its own (1d8, +3), never replaced by this one.
 *
 * Pure: the sheet (usePowerMath), the builder's stamp and the delve seat (usePowerUsage, heroSetup) all read it.
 */
import type { WeaponContext } from '@heroic4e/shared';
import { implementTypeOf } from '../composables/equipmentSlot.js';

/** The compendium's own name for it — exact-name buckets ("Unarmed attack:attack") match on it. */
export const UNARMED_ATTACK_NAME = 'Unarmed attack';
export const UNARMED_DIE = '1d4';
/** "Unarmed attack (Large)": a Large wielder's fist. */
export const UNARMED_DIE_LARGE = '1d6';

/** The monk's own unarmed weapon: "a weapon in the unarmed weapon group … a +3 proficiency bonus, and it deals 1d8
 *  damage" (ID_INTERNAL_WEAPON_MONK_UNARMED_STRIKE). */
export const MONK_UNARMED_STRIKE = { name: 'Monk Unarmed Strike', dice: '1d8', proficiency: 3 } as const;
export const MONK_STRIKE_RE = /\bmonk unarmed strike\b/i;

/** A builder `modify` the interpreter collected (`CharacterEvalContext.modifications`). */
export interface UnarmedModification { targetName?: string | null; targetType?: string | null; field?: string | null; value?: string | null }

/** The die the empty hand rolls: a feature's own die for "Unarmed attack" (the largest, when two name one), else the
 *  compendium's by size. */
export function unarmedDie(modifications?: Iterable<UnarmedModification> | null, size?: string | null): string {
  let best: string | null = null;
  let bestAvg = 0;
  for (const m of modifications ?? []) {
    if (String(m.targetName ?? '').trim().toLowerCase() !== UNARMED_ATTACK_NAME.toLowerCase()) continue;
    if (String(m.field ?? '').trim().toLowerCase() !== 'damage') continue;
    const die = String(m.value ?? '').trim();
    const d = /^(\d*)d(\d+)$/i.exec(die);
    if (!d) continue;
    const avg = (parseInt(d[1] || '1', 10) * (parseInt(d[2], 10) + 1)) / 2;
    if (avg > bestAvg) { best = `${parseInt(d[1] || '1', 10)}d${d[2]}`; bestAvg = avg; }
  }
  if (best) return best;
  return /^large$/i.test(String(size ?? '').trim()) ? UNARMED_DIE_LARGE : UNARMED_DIE;
}

/** The weapon context the sheet's workup swings with an empty hand. `unarmed` marks it: it is no item, so the custom
 *  print sheet gives it no weapon row (its basic-attack line comes from the Melee Basic Attack card). */
export function unarmedWeaponContext(opts: { modifications?: Iterable<UnarmedModification> | null; size?: string | null } = {}): WeaponContext & { unarmed: true } {
  return {
    name: UNARMED_ATTACK_NAME,
    baseName: UNARMED_ATTACK_NAME,
    groups: ['unarmed'],
    proficiencyBonus: 0,
    proficient: false,
    damageDice: unarmedDie(opts.modifications, opts.size),
    handsRequired: 'One-Handed',
    enhancement: 0,
    weaponCategory: 'improvised melee',
    unarmed: true,
  };
}

/** What a stored equipment row says about itself, for `isNonWeaponImplementRow`. */
export interface HandRowLike {
  name?: string | null;
  weaponGroup?: string | null;
  weaponCategory?: string | null;
  magicItemType?: string | null;
  implementGroup?: string | null;
  implementEquiv?: string | null;
  rawRules?: Array<{ tag?: string; attrs?: Record<string, string> }> | null;
  enchantment?: { rawRules?: Array<{ tag?: string; attrs?: Record<string, string> }> | null } | null;
}

/** Does this row declare a weapon it is swung as (`modify Field="WeaponEquiv"`: an Iron Wand or a Battle-Pact Rod is a
 *  mace)? */
function declaresWeaponEquiv(row: HandRowLike): boolean {
  return [...(row.rawRules ?? []), ...(row.enchantment?.rawRules ?? [])].some(n => n?.tag === 'modify'
    && String(n.attrs?.['Field'] ?? n.attrs?.['field'] ?? '').trim() === 'WeaponEquiv');
}

/**
 * Is the row in the main hand an implement that is no weapon — a wand, an orb, a rod, a tome, a totem, a holy symbol,
 * a ki focus — so weapon attacks read the hand as empty? The sheet's own reading (usePowerMath.mainHandSwings, 0.8.317),
 * for readers that have the stored row but not the compendium card (the delve's quick math). A staff is a quarterstaff
 * and a row with a WeaponEquiv rule is swung as that weapon; a row with a weapon group or category is a weapon. A row
 * that names no implement type at all is left alone (it may be a weapon whose fields were never stored).
 */
export function isNonWeaponImplementRow(row: HandRowLike | null | undefined): boolean {
  if (!row) return false;
  if (String(row.weaponGroup ?? '').trim() || String(row.weaponCategory ?? '').trim()) return false;
  if (MONK_STRIKE_RE.test(String(row.name ?? ''))) return false;
  const type = implementTypeOf({
    name: row.name, magicItemType: row.magicItemType, implementGroup: row.implementGroup, implementEquiv: row.implementEquiv,
  });
  if (!type || type === 'staff') return false;
  return !declaresWeaponEquiv(row);
}
