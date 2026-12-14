import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';

/**
 * Regression: the Foundry export emitted item types ('feat', 'raceFeature',
 * 'classFeature', 'pathFeature', 'destinyFeature') that the dnd4e system
 * consolidated into ONE 'feature' type back in its v0.6.0 — and Foundry
 * aborts an entire Actor import when any embedded item carries an unknown
 * type, so exported characters "would not load" (RPG.net, on
 * Foundry v14 / dnd4e v0.9). The valid type list comes from the system
 * manifest's documentTypes.
 */

// dnd4e v0.9.2 system.json Item documentTypes
const VALID_ITEM_TYPES = new Set([
  'backpack', 'consumable', 'equipment', 'feature', 'loot',
  'power', 'ritual', 'tool', 'weapon',
]);

/** Minimal structural stand-in for useSheetData()'s return — the export
 *  only reads .value off each of these refs. */
function stubSheet() {
  const ref = <T,>(value: T) => ({ value });
  return {
    identity: ref({
      name: 'Test Warden', level: 12, race: 'Dwarf', class: 'Warden',
      paragonPath: 'Bloodwrath Guardian', epicDestiny: '', theme: 'Guttersnipe',
      background: 'Geography - Mountains', deity: 'Moradin', alignment: 'Good',
    }),
    combat: ref({ ac: 28, fort: 24, ref: 20, will: 21, hp: 97, surges: 12, surgeValue: 24, initiative: 3, speed: 5 }),
    abilities: ref([
      { key: 'Str', total: 20, mod: 5 }, { key: 'Con', total: 16, mod: 3 },
      { key: 'Dex', total: 11, mod: 0 }, { key: 'Int', total: 10, mod: 0 },
      { key: 'Wis', total: 14, mod: 2 }, { key: 'Cha', total: 8, mod: -1 },
    ]),
    skills: ref([
      { name: 'Athletics', total: 15, trained: true, ability: 'Str' },
      { name: 'Nature', total: 10, trained: true, ability: 'Wis' },
      { name: 'Acrobatics', total: 4, trained: false, ability: 'Dex' },
    ]),
    powersByUsage: ref({
      'Daily': [{
        id: 'p1', name: 'Form of the Fearsome Ram', usage: 'Daily', type: 'Attack',
        level: 1, keywords: ['Polymorph', 'Primal'], attackType: 'Melee',
        displayText: 'You assume the guardian form of the fearsome ram.', className: 'Warden',
      }],
      'Utility': [{
        id: 'p2', name: 'Weather the Storm', usage: 'Daily', type: 'Utility',
        level: 2, keywords: ['Primal'], attackType: null,
        displayText: '', className: 'Warden',
      }],
    }),
    feats: ref({ items: [{ id: 'f1', name: 'Toughness', detail: '' }] }),
    equipment: ref([
      { name: 'Craghammer', isWeapon: true, isArmor: false, equipped: false, equippedAsWeapon: true, equippedAsOffhand: false, equippedAsAmmo: false, quantity: 1, goldCost: 20, enhancement: 2, weaponProperties: 'brutal 1' },
      { name: 'Earthhide Armor', isWeapon: false, isArmor: true, equipped: true, equippedAsWeapon: false, equippedAsOffhand: false, equippedAsAmmo: false, quantity: 1, goldCost: 30, enhancement: 1 },
      { name: 'Adventurer\'s Kit', isWeapon: false, isArmor: false, equipped: false, equippedAsWeapon: false, equippedAsOffhand: false, equippedAsAmmo: false, quantity: 1, goldCost: 15 },
    ]),
    racialTraits: ref({ items: [{ id: 't1', name: 'Cast-Iron Stomach' }] }),
    classFeatures: ref({ items: [{ id: 'c1', name: 'Font of Life', detail: 'Level 1' }] }),
    paragonPath: ref({ items: [{ id: 'pp1', name: 'Blood Guardian' }] }),
    epicDestiny: ref(null),
    proficiencies: ref({ armor: 'Cloth, leather, hide, scale', weapons: 'Simple melee, military melee', implements: '' }),
  } as never;
}

test('every exported item carries a valid dnd4e v0.9 item type', () => {
  const actor = JSON.parse(exportFoundryVttJson(stubSheet()));
  assert.ok(Array.isArray(actor.items) && actor.items.length >= 7);
  for (const item of actor.items) {
    assert.ok(VALID_ITEM_TYPES.has(item.type), `invalid item type "${item.type}" on "${item.name}"`);
  }
});

test('features consolidate into type feature with featureType', () => {
  const actor = JSON.parse(exportFoundryVttJson(stubSheet()));
  const byName = new Map(actor.items.map((i: { name: string }) => [i.name, i]));
  assert.equal((byName.get('Toughness') as any).system.featureType, 'feat');
  assert.equal((byName.get('Cast-Iron Stomach') as any).system.featureType, 'race');
  assert.equal((byName.get('Font of Life') as any).system.featureType, 'class');
  assert.equal((byName.get('Blood Guardian') as any).system.featureType, 'path');
});

test('powers use v0.9 field names (keyWords, powerType) and weapons are weapon items', () => {
  const actor = JSON.parse(exportFoundryVttJson(stubSheet()));
  const ram = actor.items.find((i: any) => i.name === 'Form of the Fearsome Ram');
  assert.deepEqual(ram.system.keyWords, ['Polymorph', 'Primal']);
  assert.equal(ram.system.useType, 'daily');
  assert.ok(!('keywords' in ram.system), 'old lowercase keywords field must be gone');
  assert.ok(!('powertType' in ram.system), 'the powertType typo must be gone');
  const utility = actor.items.find((i: any) => i.name === 'Weather the Storm');
  assert.equal(utility.system.powerType, 'utility');
  const hammer = actor.items.find((i: any) => i.name === 'Craghammer');
  assert.equal(hammer.type, 'weapon');
  assert.equal(hammer.system.enhance, 2);
  const kit = actor.items.find((i: any) => i.name === 'Adventurer\'s Kit');
  assert.equal(kit.type, 'loot');
});

test('actor details use current field names (paragon/epic, surges under details)', () => {
  const actor = JSON.parse(exportFoundryVttJson(stubSheet()));
  assert.equal(actor.type, 'Player Character');
  assert.equal(actor.system.details.paragon, 'Bloodwrath Guardian');
  assert.ok(!('parpiath' in actor.system.details), 'parpiath typo must be gone');
  assert.ok(!('epicdest' in actor.system.details), 'epicdest must be gone');
  assert.equal(actor.system.details.surges.max, 12);
  assert.equal(actor.system.skills.ath.training, 5);
  assert.equal(actor.system.skills.acr.training, 0);
  assert.equal(actor.system.movement.base.base, 5);
});

// 0.8.348 (kNAltEkUv7WVBVCSPT1V): dnd4eBeta's details.mjs declares `tier` a NumberField (1/2/3);
// the word form ('paragon') failed Actor validation on import ("tier: must be a number").
test('details.tier is the number dnd4eBeta validates (1 heroic, 2 paragon, 3 epic)', () => {
  const actor = JSON.parse(exportFoundryVttJson(stubSheet()));
  const tier = actor.system?.details?.tier;
  assert.equal(typeof tier, 'number', `tier should be a number, got ${JSON.stringify(tier)}`);
  assert.ok([1, 2, 3].includes(tier), `tier ${tier} is not 1, 2 or 3`);
});
