/**
 * sHlLtCzaugYjDO3VJ3LA (app 0.8.297): "Double weapons (double scimitar, double axe) require
 * both hands, so don't allow for the secondary end to be used in the off hand. This means ranger attacks
 * using the off hand can't be used."
 *
 * Adventurer's Vault, "Double Weapons": a double weapon is wielded in two hands; its primary end is a
 * main-hand weapon and its secondary end counts as an off-hand weapon (with the Off-Hand property), so a
 * wielder qualifies for anything that needs "wielding two melee weapons" / an off-hand weapon (Twin Strike,
 * Two-Weapon Fighting, the ranger's Two-Blade Fighting Style) — without a separate item ever occupying the
 * off hand, and without a free hand either.
 *
 * The compendium's own data (double axe/sword/flail/scimitar, urgrosh — checked via the prod API) never
 * prints "Double" among the item's Properties (it prints Defensive/Stout/High Crit instead); the one
 * reliable signal is the Full Text's own category line ("Superior double melee weapon"). `weaponPropertiesFrom`
 * (compileItemPower.ts) reads that into `WeaponInfo.double`; `wieldingOf` (modifiers.ts) reads `double` as a
 * fallback for the offhand/twoWeapons/handFree cases of the `self.wielding` predicate.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { weaponPropertiesFrom } from '../../src/combat/compileItemPower.js';
import { evalPredicate, hasFreeHand, type EvalContext } from '../../src/combat/modifiers.js';
import type { Combatant, WeaponInfo } from '../../src/combat/types.js';

describe('sHlLtCzaugYjDO3VJ3LA — double weapons and the off hand', () => {
  it('weaponPropertiesFrom flags a double weapon from its Full Text category line, not a printed "Double" property', () => {
    // Double Scimitar (Eberron Player's Guide, ID_FMP_WEAPON_83): Properties print Defensive/High Crit/Stout,
    // never "Double" — the Full Text's "Superior double melee weapon" line is what says so.
    const scimitar = weaponPropertiesFrom({
      Properties: 'Defensive, High Crit, Stout',
      Damage: '1d6',
      'Hands Required': 'One-Handed',
      'Full Text': 'Double Scimitar\rSuperior double melee weapon\rCost: 40 gp\rDamage: 1d6',
    });
    assert.equal(scimitar.double, true);
    assert.equal(scimitar.twoHanded, undefined, 'a double weapon is not a two-handed weapon for versatile/shield purposes');

    // Urgrosh (Adventurer's Vault, ID_FMP_WEAPON_69): same category line, different Properties.
    const urgrosh = weaponPropertiesFrom({
      Properties: 'Defensive, Stout',
      Damage: '1d12',
      'Hands Required': 'One-Handed',
      'Full Text': 'Urgrosh\rSuperior double melee weapon\rCost: 10 gp\rDamage: 1d12',
    });
    assert.equal(urgrosh.double, true);

    // A card that DOES print "Double" as a Property literally (homebrew, or a future compendium fix).
    const homebrew = weaponPropertiesFrom({ Properties: 'Double', Damage: '1d8', 'Hands Required': 'One-Handed' });
    assert.equal(homebrew.double, true);

    // An ordinary two-handed weapon's Full Text never says "double melee weapon" — no false positive.
    const greatsword = weaponPropertiesFrom({
      Properties: 'Heavy Blade',
      Damage: '1d10',
      'Hands Required': 'Two-Handed',
      'Full Text': 'Greatsword\rMartial melee weapon\rCost: 15 gp\rDamage: 1d10',
    });
    assert.equal(greatsword.double, undefined);
  });

  const evalCtx = (weapon: Partial<WeaponInfo> | null, attacker: Partial<Combatant>): EvalContext =>
    ({
      state: {} as never, terrain: {} as never,
      attacker: { weapon, offHand: null, shield: false, ...attacker } as never,
      target: null, power: null, attackKind: null, weapon, charging: false,
      isOpportunityAttack: false, ca: false, flanking: false,
    }) as never;

  it('self.wielding "offhand" and "twoWeapons" are true for a double weapon with nothing separate in the off hand', () => {
    const doubleAxe: Partial<WeaponInfo> = { name: 'Double axe', groups: ['axe'], dieExpr: '1d10', properties: ['stout'], double: true };
    const offhand = evalPredicate({ kind: 'self.wielding', what: 'offhand' }, evalCtx(doubleAxe, {}));
    const twoWeapons = evalPredicate({ kind: 'self.wielding', what: 'twoWeapons' }, evalCtx(doubleAxe, {}));
    assert.equal(offhand.applies, true, 'a double weapon satisfies "wielding an off-hand weapon"');
    assert.equal(twoWeapons.applies, true, 'a double weapon satisfies "wielding two melee weapons" (Ranger Two-Blade Fighting Style, Twin Strike)');

    // Control: an ordinary one-handed weapon with nothing in the off hand does NOT satisfy either.
    const longsword: Partial<WeaponInfo> = { name: 'Longsword', groups: ['heavy blade'], dieExpr: '1d8', properties: [] };
    assert.equal(evalPredicate({ kind: 'self.wielding', what: 'offhand' }, evalCtx(longsword, {})).applies, false);
    assert.equal(evalPredicate({ kind: 'self.wielding', what: 'twoWeapons' }, evalCtx(longsword, {})).applies, false);
  });

  it('a double weapon never counts as "twoHanded" (versatile/Two-Handed Weapon Talent stay unaffected)', () => {
    const doubleAxe: Partial<WeaponInfo> = { name: 'Double axe', groups: ['axe'], dieExpr: '1d10', properties: ['stout'], double: true };
    assert.equal(evalPredicate({ kind: 'self.wielding', what: 'twoHanded' }, evalCtx(doubleAxe, {})).applies, false);
  });

  it('hasFreeHand stays false for a double weapon even when no off-hand WeaponInfo was synthesized', () => {
    const doubleAxe: WeaponInfo = { name: 'Double axe', groups: ['axe'], dieExpr: '1d10', properties: ['stout'], double: true } as WeaponInfo;
    const c = { weapon: doubleAxe, offHand: null, shield: false } as unknown as Combatant;
    assert.equal(hasFreeHand(c), false, 'both hands hold the double weapon; Grab and similar "a hand free" checks must fail');
  });

  it('control: an empty-handed combatant still has a free hand', () => {
    const c = { weapon: null, offHand: null, shield: false } as unknown as Combatant;
    assert.equal(hasFreeHand(c), true);
  });
});
