/**
 * 0.8.362 (aS91guVB — "Cannot add homebrew items to character"): a user made an item in their own pack
 * (Item Type Weapon, Weapon Base "Longsword", +1 enhancement) and found it in the compendium, but there was no button
 * to add it. A homebrew entry opens on its own page (HomebrewEntryViewPage), which had no "Add to Character"; and the
 * builder's add (`addEquipmentByEntryId`, the deep link an official item's page uses) asked the official server for
 * the id, so a homebrew id came back "Item not found". The page now has the button, and the add reads the pack.
 *
 *  1. their editor item on a Longsword base is added as the Longsword with their item as its enchantment (+1), in the
 *     main hand — the row the Gear step's own Buy writes;
 *  2. a .part's plain weapon (the Quillwood Longbow) is added as itself, with its group, hands and properties;
 *  3. a homebrew power is refused with a reason.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-add-to-character-1129.test.mts
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

const HALFLING = 'ID_FMP_RACE_5';
const RANGER = 'ID_FMP_CLASS_5';
const PACK = 'packCustomItems';

let drafts: Any[] = [];
before(async () => {
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const xml = readFileSync(new URL('../data/homebrew/sample-weapons.part', import.meta.url), 'utf8');
  drafts = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
});

/** The user's entry as the homebrew editor saves it (screenshot 3 of the report). */
const TESTTEST: Any = {
  id: 'testtest', packId: PACK, name: 'testtest', category: 'item', level: 1, tier: 'heroic',
  magicItemType: 'Weapon', itemSlot: 'Weapon', rarity: 'Common', goldCost: 1,
  shortDescription: 'aaa', flavor: 'ddd', description: 'aaa',
  fields: {
    Property: '+1 enhancement bonus to damage and to hit', Power: 'Daily - Gain Hunger',
    'Enhancement Bonus': '1', 'Weapon Base': 'Longsword',
  },
};
const POWER: Any = { id: 'pw', packId: PACK, name: 'Gain Hunger', category: 'power', level: 1, fields: {} };

async function freshStore(): Promise<Any> {
  const bow = { ...drafts.find(d => d.name === 'Quillwood Longbow'), id: 'bow', packId: PACK };
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: 'Custom Items', ownerUid: 'u' }, entries: [TESTTEST, bow, POWER] } },
  };
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HALFLING);
  await store.setClass(RANGER);
  store.recompute();
  return store;
}

test('a user\'s item on a Longsword base: the Longsword, their item its +1 enchantment, in the main hand', async () => {
  const store = await freshStore();
  const res = await store.addEquipmentByEntryId(`homebrew:${PACK}:testtest`);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.name, 'testtest');
  const row = store.selectedEquipmentList.find((e: Any) => e.enchantment?.name === 'testtest');
  assert.ok(row, `rows: ${JSON.stringify(store.selectedEquipmentList.map((e: Any) => e.name))}`);
  assert.equal(row.name, 'Longsword');
  assert.equal(row.weaponGroup, 'Heavy Blade');
  assert.equal(row.equippedSlot, 'mainHand');
  assert.equal(row.enchantment.internalId, `homebrew:${PACK}:testtest`);
  assert.equal(row.enchantment.enhancement, 1);
  assert.ok(!String(row.id).startsWith('homebrew:'), 'the row is keyed by the base, as the Gear step keys it');
});

test('a .part plain weapon is added as itself, with its own group, hands and properties', async () => {
  const store = await freshStore();
  const res = await store.addEquipmentByEntryId(`homebrew:${PACK}:bow`);
  assert.equal(res.ok, true, res.error);
  const row = store.selectedEquipmentList.find((e: Any) => e.name === 'Quillwood Longbow');
  assert.ok(row);
  assert.equal(row.id, `homebrew:${PACK}:bow`);
  assert.equal(row.weaponGroup, 'Bow');
  assert.equal(row.handsRequired, 'Two-Handed');
  assert.match(row.weaponProperties, /Small/);
  assert.equal(row.magicItemType, undefined, 'a plain weapon has no magic item type');
  assert.equal(row.equippedSlot, 'mainHand');
});

test('a homebrew power is not equipment', async () => {
  const store = await freshStore();
  const res = await store.addEquipmentByEntryId(`homebrew:${PACK}:pw`);
  assert.equal(res.ok, false);
  assert.match(res.error, /can't be added as equipment/);
});
