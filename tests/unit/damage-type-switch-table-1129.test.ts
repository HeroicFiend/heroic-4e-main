/**
 * 0.8.362 (7FwMjqsL): the table's quick math (usePowerUsage) reads the Gear step's damage-type switch on the
 * saved row of the item the attack is made with — the weapon for a weapon power, the implement for an implement power —
 * and retypes the card's keywords and damage lines. An "untyped damage only" switch (Flaming Weapon) leaves a card that
 * already deals a type of its own alone. The store-level road to the delve is tests/store/damage-type-switch-seat-1129.
 *
 * Run: node --import tsx --test tests/unit/damage-type-switch-table-1129.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';

const SCORES = { Str: 18, Con: 14, Dex: 10, Int: 16, Wis: 12, Cha: 8 };
const FIELDS: Record<string, Record<string, string>> = {
  strike: { 'Power Usage': 'At-Will', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.', Miss: 'Half damage.' },
  burn: { 'Power Usage': 'At-Will', 'Attack Type': 'Melee weapon', Keywords: 'Fire, Weapon', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier fire damage.' },
  bolt: { 'Power Usage': 'At-Will', 'Attack Type': 'Ranged 10', Keywords: 'Arcane, Implement', Attack: 'Intelligence vs. Reflex', Hit: '1d8 + Intelligence modifier damage.' },
};

function cards(equipment: unknown[]): Map<string, VttPower> {
  const build = ref({
    id: 'b1', name: 'Exo', className: 'Fighter', version: 3, level: 1,
    selectedPowers: { a: { id: 'strike', name: 'Strike' }, b: { id: 'burn', name: 'Burn' }, c: { id: 'bolt', name: 'Bolt' } },
    selectedFeats: {}, selectedEquipment: equipment, trainedSkills: [],
  } as never);
  const details = ref(new Map(Object.entries(FIELDS).map(([id, f]) => [id, { fields: f }])) as never);
  return new Map(usePowerUsage(build, details, ref(SCORES as never)).sheetPowers.value.map(p => [p.name, p]));
}

test('a dagger switched to cold: the weapon card is cold, the implement card is not', () => {
  const c = cards([{ id: 'd', name: 'Dagger', equippedSlot: 'mainHand', weaponGroup: 'Light Blade', damageTypeSwitch: { type: 'cold' } }]);
  const strike = c.get('Strike')!;
  assert.deepEqual(strike.keywords, ['Martial', 'Weapon', 'Cold']);
  assert.equal(strike.hitLine, '1[W] + Strength modifier cold damage.');
  assert.equal(strike.damageTypeSwitched, 'cold');
  const burn = c.get('Burn')!;
  assert.deepEqual(burn.keywords, ['Weapon', 'Cold'], 'all damage the weapon deals is cold: the fire keyword goes');
  assert.equal(burn.hitLine, '1[W] + Strength modifier cold damage.');
  assert.equal(c.get('Bolt')!.damageTypeSwitched, undefined);
});

test('an untyped-only switch (Flaming Weapon) leaves a card that deals fire of its own, retypes an untyped one', () => {
  const c = cards([{ id: 'd', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', damageTypeSwitch: { type: 'fire', untypedOnly: true } }]);
  assert.equal(c.get('Strike')!.damageTypeSwitched, 'fire');
  assert.equal(c.get('Burn')!.damageTypeSwitched, undefined);
  assert.deepEqual(c.get('Burn')!.keywords, ['Fire', 'Weapon']);
});

test('an implement switched to lightning: the implement card deals lightning', () => {
  const c = cards([
    { id: 'o', name: 'Orb of Storms +1', equippedSlot: 'implement', magicItemType: 'Orb', enchantment: { enhancement: 1 }, damageTypeSwitch: { type: 'lightning' } },
  ]);
  const bolt = c.get('Bolt')!;
  assert.equal(bolt.damageTypeSwitched, 'lightning');
  assert.equal(bolt.hitLine, '1d8 + Intelligence modifier lightning damage.');
  assert.equal(c.get('Strike')!.damageTypeSwitched, undefined, 'the empty hand is no switched item');
});

test('nothing switched: the cards are as printed', () => {
  const c = cards([{ id: 'd', name: 'Dagger', equippedSlot: 'mainHand', weaponGroup: 'Light Blade' }]);
  assert.deepEqual(c.get('Strike')!.keywords, ['Martial', 'Weapon']);
  assert.equal(c.get('Strike')!.hitLine, FIELDS.strike.Hit);
  assert.equal(c.get('Strike')!.damageTypeSwitched, undefined);
});
