/**
 * A two-handed weapon cannot be swung with an occupied off hand (PHB p.215).
 *
 * The delve seat synthesises a melee basic attack when the sheet has none, so
 * charges and opportunity attacks have something to use. It did that for a
 * two-handed quarterstaff while an orb sat in the off hand — a swing the
 * character cannot make, put on the bar as though they could (pass69, builder
 * lane). The staff alone still gets its basic; the staff plus a full off hand
 * gets a named note instead.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

const stamp: HeroStamp = {
  maxHp: 60, surgesPerDay: 9, surgeValue: 15, speed: 6,
  abilities: { Str: 14, Con: 16, Dex: 12, Int: 20, Wis: 11, Cha: 10 },
  defenses: { ac: 21, fortitude: 18, reflex: 20, will: 17 },
  attackRiders: [],
  proficiencies: ['Implement Proficiency (Staff)', 'Implement Proficiency (Orb)'],
};

const STAFF = {
  id: 'eq-staff', internalId: 'ID_FMP_WEAPON_10', name: 'Quarterstaff',
  equippedSlot: 'mainHand', weaponGroup: 'Staff', handsRequired: 'Two-Handed', rawRules: [],
};
const ORB = {
  id: 'eq-orb', internalId: 'ID_FMP_MAGIC_ITEM_ORB', name: 'Orb of Ultimate Imposition +2',
  equippedSlot: 'offHand', magicItemType: 'Orb', enhancement: 2, rawRules: [],
};
const SHIELD = {
  id: 'eq-shield', internalId: 'ID_FMP_ARMOR_SHIELD', name: 'Light Shield',
  equippedSlot: 'offHand', rawRules: [],
};

const staffFields = {
  Group: 'Staff', Damage: '1d8', 'Hands Required': 'Two-Handed',
  'Weapon Category': 'Simple Melee', 'Proficiency Bonus': '2', 'Item Slot': 'Two-Hands',
};

function seatWith(equipment: Array<Record<string, unknown>>, items: Array<{ id: string; name: string; slot: string; fields: Record<string, string> }>) {
  return buildHeroSetup(
    { name: 'Wizard', level: 10, className: 'Wizard', payload: { version: 3, level: 10, selectedEquipment: equipment, selectedFeats: [] } },
    stamp, new Map(), seat,
    { features: [], items: items.map(i => ({ ...i, enhancement: 0, level: null, category: 'weapon' as string, hasBuilderRules: false })) },
  );
}

describe('a two-handed weapon needs both hands', () => {
  it('staff alone: the synthesized two-handed melee basic is on the bar', () => {
    const built = seatWith([STAFF], [{ id: 'eq-staff', name: 'Quarterstaff', slot: 'mainHand', fields: staffFields }]);
    assert.equal(built.setup.weapon?.name, 'Quarterstaff');
    assert.equal(built.setup.weapon?.twoHanded, true, 'the staff is two-handed');
    const mba = built.setup.powers.find(p => p.basic === 'melee');
    assert.ok(mba, `expected a melee basic; saw ${JSON.stringify(built.setup.powers.map(p => p.name))}`);
    assert.equal(mba.synthesized, true);
    assert.equal(built.warnings.some(w => /cannot be swung/.test(w)), false);
  });

  it('staff + orb: no melee basic, and the Start says why', () => {
    const built = seatWith([STAFF, ORB], [
      { id: 'eq-staff', name: 'Quarterstaff', slot: 'mainHand', fields: staffFields },
      { id: 'eq-orb', name: 'Orb of Ultimate Imposition +2', slot: 'offHand', fields: { 'Magic Item Type': 'Orb', Implement: 'Orb' } },
    ]);
    assert.equal(built.setup.powers.some(p => p.basic === 'melee'), false,
      'a two-handed weapon with a full off hand has no melee basic to swing');
    const note = built.warnings.find(w => /No Melee Basic Attack/.test(w));
    assert.ok(note, `expected a named note; saw ${JSON.stringify(built.warnings)}`);
    assert.match(note, /Quarterstaff is two-handed/);
    assert.match(note, /Orb of Ultimate Imposition \+2/);
    assert.match(note, /PHB p\.215/);
    // Never silent: the same sentence is a noted line on the Start summary.
    assert.ok(built.notAutomated.some(n => /No Melee Basic Attack/.test(n.text)), 'the Start summary carries it too');
  });

  it('staff + shield: the same, named for the shield', () => {
    const built = seatWith([STAFF, SHIELD], [
      { id: 'eq-staff', name: 'Quarterstaff', slot: 'mainHand', fields: staffFields },
      { id: 'eq-shield', name: 'Light Shield', slot: 'offHand', fields: { 'Armor Type': 'Shield', 'Armor Category': 'Light Shields', 'Shield Bonus': '1' } },
    ]);
    assert.equal(built.setup.powers.some(p => p.basic === 'melee'), false);
    assert.ok(built.warnings.some(w => /No Melee Basic Attack/.test(w) && /Shield/i.test(w)));
  });

  it('a ONE-handed weapon with a full off hand still gets its basic', () => {
    const sword = { id: 'eq-sword', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [] };
    const built = seatWith([sword, ORB], [
      { id: 'eq-sword', name: 'Longsword', slot: 'mainHand', fields: { Group: 'Heavy Blade', Damage: '1d8', 'Hands Required': 'One-Handed', 'Proficiency Bonus': '3' } },
      { id: 'eq-orb', name: 'Orb of Ultimate Imposition +2', slot: 'offHand', fields: { 'Magic Item Type': 'Orb', Implement: 'Orb' } },
    ]);
    assert.equal(built.setup.weapon?.twoHanded, undefined, 'a longsword is one-handed');
    assert.ok(built.setup.powers.some(p => p.basic === 'melee'), 'the off hand does not block a one-handed swing');
  });
});
