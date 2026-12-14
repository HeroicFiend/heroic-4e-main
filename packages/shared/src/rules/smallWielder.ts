/**
 * Small wielders (PH p.215 "Small Characters", p.218 the Small property).
 *
 * The rules, from the book:
 *  - A Small character can't use two-handed weapons.
 *  - A Small character must use a versatile weapon two-handed, and gains no
 *    extra damage for doing so.
 *  - The "Small" weapon property (Adventurer's Vault) exempts a two-handed or
 *    versatile weapon from both restrictions: a Small character uses it the
 *    way a Medium character would.
 *
 * One legality authority for the builder's gear step, the 1H/2H toggle and
 * the weapon damage math. Size is the race's `Size` text property ("Small",
 * "Medium"); anything Tiny or smaller counts as Small here — the book has no
 * separate tier below it.
 */

export interface WielderWeapon {
  name?: string;
  handsRequired?: string | null;
  weaponProperties?: string | null;
}

export function isSmallSize(size: string | null | undefined): boolean {
  return /^(tiny|small)$/i.test(String(size ?? '').trim());
}

function props(w: WielderWeapon): string[] {
  return String(w.weaponProperties ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

/** The AV "Small" property — the weapon is built for Small hands. */
export function hasSmallProperty(w: WielderWeapon): boolean {
  return props(w).includes('small');
}

export function isVersatile(w: WielderWeapon): boolean {
  return props(w).includes('versatile');
}

export function isTwoHanded(w: WielderWeapon): boolean {
  return String(w.handsRequired ?? '').toLowerCase() === 'two-handed';
}

/** Can a character of this size wield the weapon at all? Only two-handed
 *  weapons without the Small property are barred, and only to Small wielders. */
export function canWieldAtSize(size: string | null | undefined, w: WielderWeapon): { ok: boolean; reason?: string } {
  if (!isSmallSize(size)) return { ok: true };
  if (isTwoHanded(w) && !hasSmallProperty(w)) {
    return { ok: false, reason: `Small characters can't use two-handed weapons — ${w.name ?? 'this weapon'} needs the Small property (PH p.215).` };
  }
  return { ok: true };
}

/** A Small wielder's versatile weapon (without the Small property) is held
 *  two-handed whether or not the toggle says so: it fills both hands and
 *  blocks a shield or off-hand item. */
export function versatileForcedTwoHanded(size: string | null | undefined, w: WielderWeapon): boolean {
  return isSmallSize(size) && isVersatile(w) && !hasSmallProperty(w);
}

/** Does the versatile +1 damage apply? Never to a Small wielder forced into
 *  the two-handed grip (PH p.215: "doesn't deal additional damage"). */
export function versatileBonusApplies(size: string | null | undefined, w: WielderWeapon, versatileMode: string | undefined): boolean {
  if (!isVersatile(w)) return false;
  if (versatileForcedTwoHanded(size, w)) return false;
  return versatileMode === '2h';
}

/** Does the main-hand weapon occupy both hands for this wielder? True for a
 *  two-handed weapon, a versatile weapon toggled to 2H, or a Small wielder's
 *  versatile weapon regardless of the toggle. */
export function occupiesBothHands(size: string | null | undefined, w: (WielderWeapon & { versatileMode?: string }) | null | undefined): boolean {
  if (!w) return false;
  if (isTwoHanded(w)) return true;
  if (versatileForcedTwoHanded(size, w)) return true;
  return isVersatile(w) && w.versatileMode === '2h';
}
