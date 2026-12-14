/**
 * Can a stored equipment row serve as an implement? Pure — no store, no Vue — so the sheet, the Gear step and the
 * unit tests read one rule. Moved out of usePowerMath.ts in 0.8.332 (that module reads import.meta.env and cannot be
 * imported under Node).
 */
import { IMPLEMENT_TYPES } from '../composables/equipmentSlot.js';
import { implementTypeFromName } from '@heroic4e/shared/rules/attackRiders.js';

/** 0.8.351 (B-RULES3, B-RULES2's star probe): the PHB's mundane implements are GEAR rows — Wand Implement
 *  (ID_FMP_GEAR_14), Orb/Rod/Staff/Tome Implement, Holy Symbol, Totem, Ki Focus — with no implementGroup and no magic
 *  item type; their type is in the name and nowhere else (prod/local rows, Nov 5). A mundane implement is still an
 *  implement (RC "Implements": it confers no enhancement, but implement powers go through it, and Implement Expertise
 *  applies — the Ki Focus row says so). Only a gear row whose WHOLE name is an implement type (strict reading — "Dowsing
 *  Rod" is not a rod implement) counts. Returns the type, or null. */
export function mundaneImplementType(e: { internalId?: string; name?: string; magicItemType?: string }): string | null {
  if (!/_GEAR_/.test(e.internalId ?? '') || (e.magicItemType ?? '').trim()) return null;
  return implementTypeFromName(e.name);
}

/** Can this stored item serve as an implement (for Dual Implement
 *  Spellcaster's off-hand check)? Superior implements carry no
 *  implementGroup/magicItemType — their internal id is the discriminator.
 *  Staff-group WEAPONS count too: a wizard's quarterstaff is a staff
 *  implement (a user's build: Mindwarp staff + enchanted quarterstaff
 *  never triggered DIS because the quarterstaff read as weapon-only). */
export function isImplementCapable(e: { implementGroup?: string; implementEquiv?: string; magicItemType?: string; internalId?: string; name?: string; weaponGroup?: string | null; rawRules?: Array<{ tag: string; attrs?: Record<string, string> }>;
  /** 0.8.332 (5q7iSrscb83CUyYVhOXR — Short Spear + Alfsair Spear +3): a composed item's declaration lives on
   *  its ENCHANTMENT half ("Classes that use totems can use this spear as an implement"), and reading the base row alone
   *  showed the spear as a weapon only — no implement star, so the mundane staff in the implement slot kept every druid
   *  attack at +0. Both halves are read. */
  enchantment?: { implementEquiv?: string; magicItemType?: string; internalId?: string; rawRules?: Array<{ tag: string; attrs?: Record<string, string> }> } | null }): boolean {
  if (e.enchantment && isImplementCapable({ ...e.enchantment, enchantment: null })) return true;
  return !!e.implementGroup
    // _ImplementEquiv specific — weapliments with no rules node at all
    // (Shrieking Songbow's "Instrument").
    || !!e.implementEquiv
    || IMPLEMENT_TYPES.has((e.magicItemType ?? '').toLowerCase())
    || (e.internalId ?? '').includes('SUPERIOR_IMPLEMENT')
    || (e.weaponGroup ?? '').toLowerCase().includes('staff')
    || !!mundaneImplementType(e)
    // Weapliment self-declarations on the item's own rules (Unforgettable
    // Cudgel's "totem implement", Songblade's _ImplementForPower). The
    // engine-side requires check (power source) happens in
    // resolveWeapliments; here we only need "could be an implement".
    || (e.rawRules ?? []).some(n => n.tag === 'modify'
      && /^(_PowerstatKeywords|_ImplementEquiv|_ImplementForClass|_ImplementForPower)$/.test((n.attrs?.['Field'] ?? n.attrs?.['field'] ?? '').trim()));
}

