/**
 * 0.8.349 (p3tmNC7vh9SnjbH2VKCO): which homebrew items read as a MUNDANE base weapon, and the two field
 * spellings (CBLoader's `Group` / prose `Enhancement`, the editor's `Weapon Group` / `Enhancement Bonus`).
 * The end-to-end path (parser → bridge → picker filters → equipped row → sheet) is tests/store/homebrew-base-weapon-1103.
 *
 * Run: node --import tsx --test tests/unit/homebrew-weapon-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  homebrewMundaneWeapon, homebrewEnhancement, homebrewWeaponGroup, homebrewItemDetail, homebrewWeaponListColumns,
} from '../../packages/client/src/utils/homebrewWeapon.ts';
import { rawToHomebrewEntry, type ParsedRulesElement } from '../../packages/client/src/utils/partFile.ts';
import { buildPartExport } from '../../packages/client/src/utils/homebrewPackTransfer.ts';

const BOW_FIELDS = { Damage: '1d10', Range: '20/40', Group: 'Bow', Properties: 'Load Free, Small', 'Hands Required': 'Two-Handed' };

test('a .part weapon with dice and a group is a mundane weapon — with or without the element type kept', () => {
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: null, fields: { ...BOW_FIELDS, 'Element Type': 'Weapon' } }), 'weapon');
  // Imported before 0.8.349: the importer's made-up "Weapon" type, no element type.
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: BOW_FIELDS }), 'weapon');
});

test('magic gear is never a base: a named Magic Item Type, an enhancement, an editor template or a based item', () => {
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: { ...BOW_FIELDS, 'Magic Item Type': 'Weapon' } }), null);
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: { ...BOW_FIELDS, Enhancement: '+2 attack rolls and damage rolls' } }), null);
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: { 'Enhancement Bonus': '1', Template: 'true' } }), null);
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: { 'Weapon Base': 'Longbow', 'Enhancement Bonus': '1' } }), null);
  // An editor magic weapon (no dice of its own) and a non-weapon element.
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Weapon', fields: { 'Enhancement Bonus': '2' } }), null);
  assert.equal(homebrewMundaneWeapon({ category: 'item', magicItemType: 'Armor', fields: BOW_FIELDS }), null);
  assert.equal(homebrewMundaneWeapon({ category: 'power', magicItemType: null, fields: BOW_FIELDS }), null);
  assert.deepEqual(homebrewWeaponListColumns({ category: 'item', magicItemType: 'Wand', fields: {} }), {});
});

test('both spellings: Group / Weapon Group, Enhancement Bonus / prose Enhancement', () => {
  assert.equal(homebrewWeaponGroup({ Group: 'Bow' }), 'Bow');
  assert.equal(homebrewWeaponGroup({ 'Weapon Group': 'Heavy Blade' }), 'Heavy Blade');
  assert.equal(homebrewEnhancement({ 'Enhancement Bonus': '3' }), 3);
  assert.equal(homebrewEnhancement({ Enhancement: '+2 attack rolls and damage rolls' }), 2);
  assert.equal(homebrewEnhancement({ Enhancement: 'none' }), undefined);
  assert.equal(homebrewEnhancement({}), undefined);
});

test('a mundane weapon\'s Properties are weapon properties; on a magic item they stay its property text', () => {
  const bow = homebrewItemDetail({ category: 'item', magicItemType: null, fields: { ...BOW_FIELDS, 'Weapon Category': 'Military Ranged', 'Proficiency Bonus': '2' } });
  assert.equal(bow.weaponProperties, 'Load Free, Small');
  assert.equal(bow.property, undefined);
  assert.equal(bow.weaponCategory, 'Military Ranged');
  assert.equal(bow.proficiencyBonus, 2);
  const magic = homebrewItemDetail({ category: 'item', magicItemType: 'Weapon', fields: { 'Enhancement Bonus': '1', Properties: 'You gain +1 to Stealth.' } });
  assert.equal(magic.property, 'You gain +1 to Stealth.');
  assert.equal(magic.enhancement, 1);
  assert.equal((magic as Record<string, unknown>).weaponProperties, undefined);
});

function el(over: Partial<ParsedRulesElement>): ParsedRulesElement {
  return {
    name: 'X', type: 'Weapon', internalId: 'ID_TEST_1', source: null, flavor: null, prereqs: null, printPrereqs: null,
    specifics: {}, rules: [], categoryRefs: [], description: '', ...over,
  };
}

test('the parser: a Weapon element with dice is plain; one without dice keeps the old "Weapon" filing', () => {
  const bow = rawToHomebrewEntry(el({ name: 'Quillwood Longbow', specifics: BOW_FIELDS }));
  assert.equal(bow.magicItemType, null);
  assert.equal(bow.fields['Element Type'], 'Weapon');
  const odd = rawToHomebrewEntry(el({ name: 'Weird Weapon', specifics: { Gold: '5' } }));
  assert.equal(odd.magicItemType, 'Weapon');
  const armor = rawToHomebrewEntry(el({ name: 'Custom Mail', type: 'Armor', specifics: { 'Armor Bonus': '6' } }));
  assert.equal(armor.magicItemType, 'Armor', 'armor is untouched');
});

test('the .part export writes a mundane weapon back as type="Weapon", and paragon paths / epic destinies at all', () => {
  const now = new Date();
  const base = { level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null, className: null,
    displayText: null, rarity: null, itemSlot: null, goldCost: null, shortDescription: null, printPrereqs: null, flavor: null,
    description: '', rulesText: null, createdAt: now, updatedAt: now };
  const { xml, exported } = buildPartExport({ id: 'p', name: 'Pack', ownerUid: 'u' } as never, [
    { ...base, id: 'a', name: 'Quillwood Longbow', category: 'item', magicItemType: null, fields: { ...BOW_FIELDS, 'Element Type': 'Weapon' } },
    { ...base, id: 'b', name: 'Sample Slayer', category: 'epicDestiny', magicItemType: null, fields: {} },
    { ...base, id: 'c', name: 'Path of Ash', category: 'paragonPath', magicItemType: null, fields: {} },
  ] as never);
  assert.equal(exported, 3);
  assert.match(xml, /name="Quillwood Longbow" type="Weapon"/);
  assert.doesNotMatch(xml, /Element Type/);
  assert.match(xml, /name="Sample Slayer" type="Epic Destiny"/);
  assert.match(xml, /name="Path of Ash" type="Paragon Path"/);
});
