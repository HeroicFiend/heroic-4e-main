/**
 * 0.8.348 (D-WEAPONS, item 7 — the 0.8.342 "left" line: "a bow-main-hand melee-or-ranged card can't melee with an
 * off-hand weapon"). A "Melee or Ranged weapon" card (`dualWeapon`) follows the MAIN hand: with a hand crossbow (or any
 * ranged weapon) there it is bound to its ranged half. PHB p.215: the power is a melee attack with a melee weapon — and
 * the off hand holds one (the rogue's hand crossbow and short sword). The seat could only name the melee half for a card
 * bound to a melee weapon (`attackModeRefusal`), so after a swap to crossbow + sword the card could not stab at all; the
 * Start-time sibling 0.8.338 seats ("<Name> (melee, Short Sword)") exists only for the hands held at Start.
 *
 * The melee half here is the card bound to the off-hand weapon: its reach, `attack.hand 'offHand'` (so `weaponFor` swings
 * that weapon — its die, its enhancement and proficiency terms), the card's own attack numbers. The off hand must be a
 * weapon that can be attacked with beside the main one (the Off-Hand property, or a feature that grants it —
 * `offHandAttackRefusal`), the rule every other off-hand swing the seat names already follows.
 */
import { isRangedWeapon, offHandAttackRefusal } from '../setup.js';
import type { Combatant, PowerDef } from '../types.js';

export function offHandMeleeHalf(actor: Pick<Combatant, 'weapon' | 'offHand' | 'passives'>, power: PowerDef): PowerDef | null {
  if (!power.dualWeapon || !power.attack || power.area.kind !== 'ranged') return null;
  const main = actor.weapon;
  const off = actor.offHand;
  if (!main || !isRangedWeapon(main) || !off || off.shield || isRangedWeapon(off)) return null;
  if (offHandAttackRefusal(main, off, actor.passives?.features)) return null;
  return {
    ...power,
    area: { kind: 'melee', reach: off.reach ?? 1, weapon: true },
    attack: { ...power.attack, kind: 'melee', hand: 'offHand' },
  };
}

/**
 * 0.8.351 (O-WEAPONS — the 0.8.348 "duplicate on the bar" line): the Start-time sibling "<Name> (melee, <off-hand>)"
 * (heroSetup, 0.8.338) and the main card's own melee half (above) offered the same stab twice when the hands were set at
 * Start. A sibling whose parent card the engine can already make as that melee attack is dropped; one the engine cannot
 * (an off-hand weapon without the Off-Hand property and no feature granting it) is kept, as before.
 */
export function withoutCoveredMeleeSiblings<P extends PowerDef>(powers: P[], actor: Pick<Combatant, 'weapon' | 'offHand' | 'passives'>): P[] {
  const covered = new Set(powers.filter(p => offHandMeleeHalf(actor, p)).map(p => `${p.id}:melee`));
  return covered.size ? powers.filter(p => !covered.has(p.id)) : powers;
}
