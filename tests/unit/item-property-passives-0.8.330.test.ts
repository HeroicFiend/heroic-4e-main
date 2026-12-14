/**
 * 0.8.330 (lane pn-item-lines): an item's Property compiles through the same feature compiler a feat does, and the
 * seat dropped every standing result that was not a trigger, a modifier, an aura or a resistance — while the sheet line
 * said "automated". Shadowdance Armor's "Your area and ranged attacks don't provoke opportunity attacks" (five Vampire
 * seatings) never reached the engine; neither did Sash of Regeneration's regeneration, Fishscale Armor's swim speed or
 * Clearing Cleats' "You ignore difficult terrain". The cards below are the compendium's own (local mirror).
 *
 * Run: node --import tsx --test tests/unit/item-property-passives-0.8.330.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const stamp: HeroStamp = {
  maxHp: 120, surgesPerDay: 10, surgeValue: 30, speed: 6,
  abilities: { Str: 12, Con: 14, Dex: 16, Int: 10, Wis: 12, Cha: 18 },
  defenses: { ac: 30, fortitude: 26, reflex: 28, will: 27 },
  proficiencies: [],
};
const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

type Card = { name: string; fields: Record<string, string>; enhancement?: number; level?: number };
function seatWith(cards: Card[]) {
  return buildHeroSetup(
    { name: 'Vampire', level: 22, className: 'Vampire', payload: { version: 3, level: 22, selectedEquipment: [] } },
    stamp, new Map(), seat,
    {
      features: [],
      items: cards.map((c, i) => ({
        id: `it-${i}`, name: c.name, slot: null, enhancement: c.enhancement ?? 0, level: c.level ?? 22,
        category: 'item', fields: c.fields, hasBuilderRules: false,
      })),
    },
  );
}

describe('0.8.330 — an item Property\'s standing results reach the seat', () => {
  const built = seatWith([
    { name: 'Shadowdance Armor +1', enhancement: 1, level: 5, fields: {
      Armor: 'Cloth, leather', Enhancement: '+1 AC',
      Property: 'Your area and ranged attacks don\'t provoke opportunity attacks.',
    } },
    { name: 'Sash of Regeneration (epic tier)', fields: { Property: 'You gain regeneration 5 while you\'re bloodied.', 'Item Slot': 'Waist' } },
    { name: 'Fishscale Armor +2', enhancement: 2, level: 7, fields: { Armor: 'Hide, scale', Enhancement: '+2 AC', Property: 'You gain a swim speed equal to 3 + the armor\'s enhancement bonus.' } },
    { name: 'Clearing Cleats (epic tier)', fields: { Property: 'You ignore difficult terrain.', 'Item Slot': 'Feet' } },
  ]);

  it('Shadowdance Armor: ranged and area attacks are exempt from provoking (Passives.noProvokeAttacks)', () => {
    assert.deepEqual(built.setup.noProvokeAttacks, [{ source: 'Shadowdance Armor +1', kinds: ['area', 'ranged'], predicate: { kind: 'always' } }]);
  });

  it('Sash of Regeneration: regeneration 5 while bloodied', () => {
    assert.deepEqual(built.setup.regeneration, { amount: 5, whileBloodiedOnly: true });
  });

  it('Fishscale Armor +2: swim 5; Clearing Cleats: ignore difficult terrain', () => {
    assert.equal(built.setup.speeds?.swim, 5);
    assert.ok(built.setup.traits?.includes('ignoreDifficultTerrain'), `traits: ${JSON.stringify(built.setup.traits)}`);
  });
});

describe('0.8.330 — a weapon carries its enchantment\'s name ("with this weapon" on the enchantment\'s card)', () => {
  it('the seated longsword enchanted as Master\'s Blade +1 answers the blade\'s own weaponName scope', async () => {
    const built = buildHeroSetup(
      { name: 'Scout', level: 4, className: 'Ranger', payload: { version: 3, level: 4, selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', enchantment: { name: "Master's Blade +1", enhancement: 1 } }] } },
      stamp, new Map(), seat, { features: [], items: [] },
    );
    assert.equal(built.setup.weapon?.name, 'Longsword');
    assert.equal(built.setup.weapon?.enchantmentName, "Master's Blade +1");
    const { evalPredicate } = await import('../../packages/shared/src/combat/modifiers.ts');
    const ctx = { attacker: { weapon: built.setup.weapon }, weapon: built.setup.weapon } as never;
    assert.equal(evalPredicate({ kind: 'weaponName', any: ["Master's Blade"] }, ctx).applies, true);
    assert.equal(evalPredicate({ kind: 'weaponName', any: ['Armblade'] }, ctx).applies, false);
  });
});

describe('0.8.330 — Rhythm Blade: the stamp carries the +1 AC and Reflex; the seat adds no second one', () => {
  it('"your shield bonus to AC and Reflex increases by 1" is read, and the blade\'s own +1 AC / +1 Reflex rule nodes own it', () => {
    const built = buildHeroSetup(
      { name: 'Ranger', level: 3, className: 'Ranger', payload: { version: 3, level: 3, selectedEquipment: [] } },
      stamp, new Map(), seat,
      {
        features: [],
        items: [{
          id: 'it-rb', name: 'Rhythm Blade +1', slot: 'offHand', enhancement: 1, level: 3, category: 'item', hasBuilderRules: true,
          fields: { Weapon: 'Light Blade', Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls', Property: 'While you wield this weapon in your off hand, your shield bonus to AC and Reflex increases by 1.' },
          // raw_elements.rules (ID_FMP_MAGIC_ITEM_6985), as the compendium ships them.
          rawRules: [{ tag: 'statadd', attrs: { name: 'AC', value: '+1' } }, { tag: 'statadd', attrs: { name: 'Reflex Defense', value: '+1' } }, { tag: 'statadd', attrs: { name: 'ID_FMP_ITEM_SET_3 Set Count', type: 'Rhythm Blade', value: '+1' } }],
        } as never],
      },
    );
    const line = built.lines.find(l => /shield bonus to AC and Reflex/.test(l.text));
    assert.equal(line?.verdict, 'automated');
    assert.equal(line?.via, 'builder');
    assert.ok(!(built.setup.modifiers ?? []).some(m => m.source === 'Rhythm Blade +1' && m.applies === 'defense'), 'no engine defense modifier on top of the stamp');
  });
});
