/**
 * 0.8.348 (D-WEAPONS, #general Oct 31): the versatile two-hand grip on the SHEET's equipment rows.
 *
 * The grip is stored as `versatileMode: '1h' | '2h'` on the main-hand row (the builder's 1H/2H button, and since
 * 0.8.348 the delve drawer's "Two hands" button). The seat stamps it on the engine's weapon as `WeaponInfo.grip`
 * (combat/weaponGrip.ts), and the sheet's card adds the Versatile +1 from it (`versatileBonusApplies`).
 *
 * Two rules live here, one for each surface that edits the rows:
 *  - `dropGripWhenHandFilled`: a two-hand grip drops (to '1h') when the off hand or the shield slot is filled — the
 *    hand on the haft cannot hold a second weapon or a shield. A Small wielder's forced grip (PH p.215) is not a
 *    choice and is never dropped here; the builder already refuses the off hand to it.
 *  - `gripToggleFor`: the drawer's model — which row offers the "Two hands" button, and whether it is on.
 */
import { isVersatile, isTwoHanded, versatileForcedTwoHanded, type WielderWeapon } from './smallWielder.js';

export interface GripRow extends WielderWeapon {
  id?: string;
  name?: string;
  equippedSlot?: string | null;
  versatileMode?: '1h' | '2h' | string;
}

const OTHER_HAND_SLOTS = new Set(['offHand', 'shield']);

/** Is the other hand (the off-hand slot or the shield slot) holding something? */
export function otherHandFilledRows(rows: readonly GripRow[]): boolean {
  return rows.some(r => OTHER_HAND_SLOTS.has(String(r.equippedSlot ?? '')));
}

/**
 * The rows with a main-hand versatile weapon's '2h' grip turned back to '1h' when the other hand is filled. Returns
 * the SAME array when nothing changes, so a caller can compare by identity.
 */
export function dropGripWhenHandFilled<T extends GripRow>(rows: T[], size?: string | null): T[] {
  if (!otherHandFilledRows(rows)) return rows;
  let changed = false;
  const out = rows.map(r => {
    if (r.equippedSlot !== 'mainHand' || r.versatileMode !== '2h') return r;
    if (versatileForcedTwoHanded(size, r)) return r;
    changed = true;
    return { ...r, versatileMode: '1h' as const };
  });
  return changed ? out : rows;
}

export interface GripToggle {
  /** The main-hand row the button sits on (its id, else its name — the drawer's own item key). */
  itemKey: string;
  /** Is the weapon held in both hands now? */
  on: boolean;
  /** The button's tooltip. */
  title: string;
}

/**
 * The drawer's "Two hands" button: offered on a versatile, one-handed weapon in the main hand while nothing is in the
 * off hand or the shield slot. A Small wielder's versatile weapon is two-handed by rule with no +1 (PH p.215), so it
 * offers no button. Null when there is nothing to offer.
 */
export function gripToggleFor(rows: readonly GripRow[], size?: string | null): GripToggle | null {
  const main = rows.find(r => r.equippedSlot === 'mainHand');
  if (!main || !isVersatile(main) || isTwoHanded(main)) return null;
  if (versatileForcedTwoHanded(size, main)) return null;
  if (otherHandFilledRows(rows)) return null;
  const on = main.versatileMode === '2h';
  const name = main.name ?? 'the weapon';
  return {
    itemKey: main.id ?? name,
    on,
    title: on
      ? `${name} is held in both hands (+1 damage, Versatile). Click to hold it in one hand.`
      : `Hold ${name} in both hands: +1 damage with it (Versatile, PH p.218). Filling the off hand drops the grip.`,
  };
}

/** The rows after the drawer's grip button: the main-hand row's `versatileMode` set; nothing else moves (the button is
 *  only offered while the other hand is empty). */
export function setGripOnRows<T extends GripRow>(rows: T[], itemKey: string, grip: '1h' | '2h'): T[] {
  return rows.map(r => ((r.id ?? r.name) === itemKey && r.equippedSlot === 'mainHand' ? { ...r, versatileMode: grip } : r));
}
