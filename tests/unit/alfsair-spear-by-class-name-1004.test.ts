/**
 * 0.8.333 (tracker Nr9pffPeYKjXqsOTjTzt): Vultryx's Alfsair Spear +3 rolled at +0 in the delve.
 *
 * The compendium's rule on the spear is `_ImplementForClass = "Druid,Shaman"` — class NAMES, no id — and the
 * sheet's / seat's implement resolver matched that field by id alone, so the spear was never a candidate. With
 * the mundane staff gone from the implement slot (0.8.332's advice) nothing bound at all, and every druid attack
 * lost the +3 and the shard's +1. The rows below are Vultryx's saved rows (rules trimmed to the ones read).
 *
 * Run: node --import tsx --test tests/unit/alfsair-spear-by-class-name-1004.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectHeldImplement } from '../../packages/client/src/composables/usePowerUsage.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const shortSpear = {
  id: '622d42c6-0544-4719-aeb5-6f168e0b6fba', internalId: 'ID_TIV_WEAPON_MORDS_MAG_EMP_02', name: 'Short Spear',
  equippedSlot: 'mainHand', weaponGroup: 'Spear', weaponProperties: 'Light Thrown, Off-hand, Small', handsRequired: 'One-Handed',
  implementGroup: null, attackImplement: true,
  enchantment: {
    id: 'c44f0068-7b50-4a5a-86f0-4648436fbf8f', internalId: 'ID_FMP_MAGIC_ITEM_5725', name: 'Alfsair Spear +3', enhancement: 3,
    rawRules: [
      { tag: 'statadd', attrs: { name: 'Nature Misc', type: 'item', value: '+3' } },
      { tag: 'modify', attrs: { name: 'this', Field: '_ImplementForClass', value: 'Druid,Shaman' } },
    ],
  },
};
const dagger = {
  id: '2d36cdee-d99c-4e20-8562-a5787efcb7e9', internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', equippedSlot: 'offHand', weaponGroup: 'Light Blade',
  enchantment: { id: 'befcd6e1-12f5-410c-ae67-b0a819fe5d64', name: 'Rhythm Blade +1', enhancement: 1, rawRules: [] },
};
const DRUID_PROFS = ['Weapon Proficiency (Spear)', 'Weapon Proficiency (Quarterstaff)', 'Implement Proficiency (Staff)', 'Implement Proficiency (Totem)'];
const vultryx = (className: string | undefined) => ({
  version: 3, classInternalId: 'ID_FMP_CLASS_126', ...(className ? { className } : {}), selectedEquipment: [shortSpear, dagger],
});

test("a druid's Alfsair Spear binds as the implement by the class's name, with its +3", () => {
  const held = selectHeldImplement(vultryx('Druid'), DRUID_PROFS, null);
  assert.equal(held?.name, 'Short Spear');
  assert.equal(held?.enchantment?.enhancement, 3);
});

test('a hybrid druid answers to the base name; a fighter holding the same spear binds nothing', () => {
  assert.equal(selectHeldImplement(vultryx('Hybrid Druid'), DRUID_PROFS, null)?.name, 'Short Spear');
  assert.equal(selectHeldImplement({ ...vultryx('Fighter'), classInternalId: 'ID_FMP_CLASS_3' }, ['Weapon Proficiency (Spear)'], null), null);
});

test('the delve seat binds the spear from the character record\'s class name: implement at +3, the spear\'s group kept', () => {
  const stamp: HeroStamp = {
    maxHp: 110, surgesPerDay: 9, surgeValue: 27, speed: 6,
    abilities: { Str: 10, Con: 14, Dex: 14, Int: 10, Wis: 22, Cha: 10 },
    defenses: { ac: 28, fortitude: 24, reflex: 26, will: 29 },
    proficiencies: DRUID_PROFS,
  };
  /** Prod: Savage Rend (Druid Attack 1) — an implement attack in beast form. */
  const details = new Map([
    ['p-rend', { fields: {
      'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee touch', Keywords: 'Beast Form, Implement, Primal',
      Target: 'One creature', Attack: 'Wisdom vs. Reflex', Hit: '1d8 + Wisdom modifier damage, and you slide the target 1 square.', Class: 'Druid',
    } }],
  ]);
  const seat = { id: 'tok-v', characterId: 'c-v', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
  const payload = { ...vultryx(undefined), level: 15, selectedPowers: { 'aw-1': { id: 'p-rend', name: 'Savage Rend' } } };
  const b = buildHeroSetup({ name: 'Vultryx', level: 15, className: 'Druid', payload }, stamp, details as never, seat, { features: [], items: [] });
  assert.equal(b.setup.implement?.name, 'Short Spear', JSON.stringify(b.warnings));
  assert.equal(b.setup.implement?.enhancement, 3);
  assert.deepEqual(b.setup.implement?.groups, ['spear']);
});

test('without a class name on the build the id match stands alone, as before', () => {
  assert.equal(selectHeldImplement(vultryx(undefined), DRUID_PROFS, null), null);
  const byId = { ...shortSpear, enchantment: { ...shortSpear.enchantment, rawRules: [{ tag: 'modify', attrs: { name: 'this', Field: '_ImplementForClass', value: 'Druid (ID_FMP_CLASS_126)' } }] } };
  assert.equal(selectHeldImplement({ ...vultryx(undefined), selectedEquipment: [byId, dagger] }, DRUID_PROFS, null)?.name, 'Short Spear');
});
