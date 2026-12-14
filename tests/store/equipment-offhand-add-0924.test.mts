/**
 * The compendium's "Add to Character" (addEquipmentByEntryId) places an off-hand weapon the way the Equipment
 * step's own picker does (0.8.318 review): a weapon whose printed slot is "Off-hand" — a short sword, a dagger, a
 * gauntlet axe — added while the main hand holds a one-handed weapon takes the free off hand. It used to take the
 * main hand and send the Longsword to inventory. A main-hand weapon still competes for the main hand (GAP-1).
 *
 * Runs the REAL pinia store against golden-corpus interpreter data and recorded HTTP fixtures (the Short sword's
 * entry and equipment details are the ones builder-equipment.test.mts replays).
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const FIGHTER = 'ID_FMP_CLASS_3';
const SHORT_SWORD = '7af894ce-5fdc-4b73-82c0-6305e80d3851';   // ID_FMP_WEAPON_20, Item Slot "Off-hand"
const LONGSWORD = '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330';     // ID_FMP_WEAPON_19, Item Slot "One-hand"

async function fighterWithLongsword(extra: Array<Record<string, unknown>> = []) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: any = useBuilderV3Store();
  await store.init();
  await store.setClass(FIGHTER);
  store.setSelectedEquipment([
    { id: LONGSWORD, internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed' },
    ...extra,
  ]);
  store.recompute();
  return store;
}

const slots = (store: any) => store.selectedEquipmentList.map((e: any) => `${e.name}:${e.equippedSlot ?? 'carried'}`).sort();

// Item sets have nothing to do with where a weapon goes; answer them empty rather than record fixtures for them.
const harnessFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  if (new URL(url, 'https://heroic4e.com').pathname === '/api/interpreter/item-sets') {
    return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return harnessFetch(input, init);
}) as typeof fetch;

test('an off-hand weapon added beside a one-handed main weapon takes the off hand', async () => {
  const store = await fighterWithLongsword();
  const added = await store.addEquipmentByEntryId(SHORT_SWORD);
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal(added.replaced, undefined, 'the Longsword was not evicted');
  assert.deepEqual(slots(store), ['Longsword:mainHand', 'Short sword:offHand']);
});

test('with the off hand taken, the off-hand weapon still competes for the main hand, as before', async () => {
  const store = await fighterWithLongsword([
    { id: 'shield-row', internalId: 'ID_FMP_ARMOR_8', name: 'Heavy Shield', equippedSlot: 'shield', armorType: 'Shield', shieldBonus: 2 },
  ]);
  const added = await store.addEquipmentByEntryId(SHORT_SWORD);
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal(added.replaced, 'Longsword', 'no free off hand: the old slot competition');
  assert.deepEqual(slots(store), ['Heavy Shield:shield', 'Longsword:carried', 'Short sword:mainHand']);
});
