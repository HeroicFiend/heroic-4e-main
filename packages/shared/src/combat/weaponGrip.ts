/**
 * 0.8.348 (D-WEAPONS, #general Oct 31: "How do you equip a versatile weapon with two hands in the proving
 * grounds engine?"): the grip a VERSATILE weapon is held in.
 *
 * PH p.218, Versatile: "Versatile weapons are one-handed, but you can use them two-handed. If you do, you deal an
 * extra 1 point of damage when you roll damage for the weapon." PH p.215: a Small character must use a versatile
 * weapon two-handed and does not deal the extra damage (the "Small" weapon property lifts both).
 *
 * The grip is the player's choice and lives on the sheet (`versatileMode` on the main-hand row, the builder's 1H/2H
 * button and the delve drawer's "Two hands" button). The seat stamps it on the weapon as `WeaponInfo.grip`:
 *   'two'  held in both hands — +1 damage on weapon damage rolls with it, while the other hand holds nothing;
 *   'one'  held in one hand — no extra damage;
 *   absent a setup recorded before 0.8.348: the old rule (both hands whenever nothing else is held), so a recorded
 *          run replays as it was played.
 * A grip of 'two' drops the moment the other hand is filled (`gripAfterHands`): you cannot hold a shield or a second
 * weapon in the hand that is on the haft.
 */
import type { CreatureSize, WeaponInfo } from './types.js';

export type Grip = 'one' | 'two';

/** The parts of a combatant the grip reads. */
export interface GripHolder {
  offHand?: WeaponInfo | null;
  shield?: unknown;
  size?: CreatureSize | string | null;
}

function smallWielder(size: GripHolder['size']): boolean {
  return /^(tiny|small)$/i.test(String(size ?? ''));
}

/** Is the other hand holding anything (an off-hand weapon, a shield, the secondary end of a double weapon)? */
export function otherHandFilled(holder: GripHolder): boolean {
  return !!holder.offHand || !!holder.shield;
}

/**
 * Does this weapon deal the Versatile property's +1 on a damage roll made with it? Only a versatile, one-handed
 * weapon held two-handed, with nothing in the other hand, and never in a Small wielder's hands unless the weapon has
 * the Small property (PH p.215).
 */
export function versatileGripBonus(holder: GripHolder, weapon: WeaponInfo | null | undefined): number {
  if (!weapon?.versatile || weapon.twoHanded) return 0;
  if (weapon.grip === 'one') return 0;
  if (otherHandFilled(holder)) return 0;
  if (smallWielder(holder.size) && !weapon.small) return 0;
  return 1;
}

/** Is the main-hand weapon held in both hands right now (a two-handed weapon, or a versatile one in the two-hand
 *  grip with the other hand empty)? The table's hands view says "(both hands)" from this. */
export function mainHeldInBothHands(holder: GripHolder & { weapon?: WeaponInfo | null }): boolean {
  const w = holder.weapon;
  if (!w) return false;
  if (w.twoHanded) return true;
  return !!w.versatile && w.grip === 'two' && !otherHandFilled(holder);
}

/**
 * The main-hand weapon after a change of hands: a 'two' grip on a versatile weapon becomes 'one' when the other hand
 * is filled. Returns the same object when nothing changes (a replayed swap with no grip is untouched).
 */
export function gripAfterHands(weapon: WeaponInfo | null, offHand: WeaponInfo | null, shield?: unknown): WeaponInfo | null {
  if (!weapon || weapon.grip !== 'two') return weapon;
  if (!offHand && !shield) return weapon;
  return { ...weapon, grip: 'one' };
}

/**
 * The grip the seat stamps from the sheet's main-hand row: 'two' only when the row says '2h' and the off hand is
 * empty, else 'one'; null for a weapon that is not versatile (or is two-handed), which carries no grip at all.
 */
export function seatGripFor(weapon: WeaponInfo, row: { versatileMode?: string | null } | null | undefined, offHandFilled: boolean): Grip | null {
  if (!weapon.versatile || weapon.twoHanded) return null;
  return row?.versatileMode === '2h' && !offHandFilled ? 'two' : 'one';
}
