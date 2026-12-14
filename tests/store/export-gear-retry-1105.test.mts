/**
 * 0.8.351 (lane E-EXPORT2, owed list item 37): gear whose rules never loaded is read again before the .dnd4e export
 * warns about it. An imported character's equipped rows are bare (an id and a name); the store heals them from
 * /api/interpreter/equipment-details. When that read FAILS (the API refusing reads for a while), the heal settles as
 * quietly as one that worked, and the 0.8.349 export only warned ("The rules for Chainmail did not load…"). Now the
 * export retries through the store (retryEquipmentRules), says it is retrying, and warns only about what is still
 * missing.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/export-gear-retry-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { retryUnhydratedGear, unhydratedGear } from '../../packages/client/src/export/exportLayout.ts';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
// /api/interpreter/equipment-details for Chainmail (copied from equipment-hydration-order-0924.test.mts).
const CHAINMAIL = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail', category: 'armor',
  magicItemType: null, itemSlot: 'Body', level: null, weaponGroup: null, weaponProperties: null, handsRequired: null,
  weaponCategory: null, proficiencyBonus: null, armorType: 'Heavy', armorCategory: 'Chain', armorWorn: null,
  armorBonus: 6, shieldBonus: null, checkPenalty: -1, speedPenalty: -1, enhancement: null, implementGroup: null,
  implementEquiv: null, implementFor: null, goldCost: 40, property: null, alternateSlot: null,
  rawRules: [{ tag: 'statadd', attrs: { name: 'Armor Class', type: 'Armor', value: '6' } }],
  isDoubleWeapon: false, doubleSecondary: null,
};

/** The harness fetch, with equipment-details refused (HTTP 404, no backoff) until `failUntil` calls have been made, or
 *  while `down()` says so. One wrapper for the whole test: the store keeps the fetch it first saw. */
function installFetch(failUntil: number, down: () => boolean = () => false) {
  const inner = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === '/api/interpreter/equipment-details') {
      const n = calls++;
      if (n < failUntil || down()) return new Response('{"error":"rate limited"}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      return new Response(JSON.stringify({ items: ids.filter(id => id === CHAINMAIL.id).map(() => CHAINMAIL) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/interpreter/item-sets') {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  }) as typeof fetch;
  return { calls: () => calls, restore: () => { globalThis.fetch = inner; } };
}

async function bareFighter() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 4, classInternalId: FIGHTER,
    baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [{ id: CHAINMAIL.id, internalId: CHAINMAIL.internalId, name: 'Chainmail', equippedSlot: 'armor' }],
  }, 'bare armor', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await store.equipmentHydrated(30_000);
  return store;
}

test('a failed read leaves the armour bare; the export retries through the store, says so, and has nothing left to warn about', async () => {
  // Every read on load fails; the export's retry is answered.
  let apiDown = true;
  const net = installFetch(0, () => apiDown);
  try {
    const store = await bareFighter();
    assert.deepEqual(unhydratedGear(store.selectedEquipmentList), ['Chainmail'], 'the read on load failed: the armour is bare');
    const failing = net.calls();
    apiDown = false;
    const said: string[] = [];
    const left = await retryUnhydratedGear({
      rows: () => store.selectedEquipmentList,
      retry: store.retryEquipmentRules,
      onRetry: (names, attempt, of) => said.push(`Retrying the rules for ${names.join(', ')}… (try ${attempt} of ${of})`),
    });
    assert.deepEqual(left, [], 'nothing left to warn about');
    assert.deepEqual(said, ['Retrying the rules for Chainmail… (try 1 of 2)'], 'the retry was announced once');
    assert.equal(store.selectedEquipmentList[0].armorBonus, 6, 'the chainmail took its armor bonus');
    assert.ok(failing > 0 && net.calls() > failing);
  } finally { net.restore(); }
});

test('still failing after the retries: the export names the item, after saying it tried', async () => {
  const net = installFetch(1_000_000);
  try {
    const store = await bareFighter();
    const said: string[] = [];
    const left = await retryUnhydratedGear({
      rows: () => store.selectedEquipmentList,
      retry: store.retryEquipmentRules,
      onRetry: (_n, attempt) => said.push(String(attempt)),
      attempts: 2,
    });
    assert.deepEqual(left, ['Chainmail']);
    assert.deepEqual(said, ['1', '2']);
  } finally { net.restore(); }
});

test('no retry hook (an older store): the warning as before, no announcement', async () => {
  const said: string[] = [];
  const left = await retryUnhydratedGear({
    rows: () => [{ name: 'Scale Armor', internalId: 'ID_FMP_ARMOR_5', equippedSlot: 'armor' }],
    onRetry: () => said.push('x'),
  });
  assert.deepEqual(left, ['Scale Armor']);
  assert.deepEqual(said, []);
});
