/**
 * The compendium's "Add to Character" (addEquipmentByEntryId) puts a second ring on the free Ring 2 slot instead
 * of evicting the ring already worn — the same rule the Equipment step's picker and its inventory Equip button
 * apply (tracker jjIe4yyTe1rZL4Frjsds, 2026-10-04: three rings owned, only Ring 1 would ever fill).
 * A third ring, with both ring slots taken, competes for Ring 1 as before and the displaced ring is carried.
 *
 * Runs the REAL pinia store against golden-corpus interpreter data. The rings are synthetic entry/detail rows
 * served inline (shape: prod's "Ring of Retreat (paragon tier)" — magicItemType "Ring", itemSlot "Ring").
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_722';
const RING_A = { id: 'ring-a-0000-0000-0000-000000000001', internalId: 'ID_FMP_MAGIC_ITEM_3733', name: "Magician's Ring (paragon tier)" };
const RING_B = { id: 'ring-b-0000-0000-0000-000000000002', internalId: 'ID_FMP_MAGIC_ITEM_3751', name: 'Ring of Retreat (paragon tier)' };
const RING_C = { id: 'ring-c-0000-0000-0000-000000000003', internalId: 'ID_FMP_MAGIC_ITEM_4306', name: 'Eladrin Ring of Passage (paragon tier)' };
const RINGS = [RING_A, RING_B, RING_C];

const harnessFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  const pathname = new URL(url, 'https://heroic4e.com').pathname;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const ids: string[] = init?.body ? (JSON.parse(String(init.body)).ids ?? []) : [];
  const asked = RINGS.filter(r => ids.includes(r.id));
  if (pathname === '/api/builder/entry-details' && asked.length) {
    return json({ entries: asked.map(r => ({ ...r, category: 'item', magicItemType: 'Ring', itemSlot: 'Ring', goldCost: 21000, fields: { 'Item Slot': 'Ring', 'Magic Item Type': 'Ring' } })) });
  }
  if (pathname === '/api/interpreter/equipment-details' && asked.length) {
    return json({ items: asked.map(r => ({ id: r.id, internalId: r.internalId, name: r.name, magicItemType: 'Ring', itemSlot: 'Ring', goldCost: 21000, rawRules: [] })) });
  }
  if (pathname === '/api/interpreter/item-sets') return json({ membership: {}, sets: [] });
  return harnessFetch(input, init);
}) as typeof fetch;

async function wizard() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: any = useBuilderV3Store();
  await store.init();
  await store.setClass(WIZARD);
  store.setSelectedEquipment([]);
  store.recompute();
  return store;
}

const slots = (store: any) => store.selectedEquipmentList
  .map((e: any) => `${e.name.replace(/ \(paragon tier\)$/, '')}:${e.equippedSlot ?? 'carried'}`).sort();

test('the first ring takes Ring 1, the second takes the free Ring 2 without evicting it', async () => {
  const store = await wizard();
  const a = await store.addEquipmentByEntryId(RING_A.id);
  assert.equal(a.ok, true, JSON.stringify(a));
  const b = await store.addEquipmentByEntryId(RING_B.id);
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(b.replaced, undefined, 'the first ring stayed on');
  assert.deepEqual(slots(store), ["Magician's Ring:ring", 'Ring of Retreat:ring2']);
});

test('with both ring slots worn, a third ring takes Ring 1 and the displaced ring is carried, not lost', async () => {
  const store = await wizard();
  await store.addEquipmentByEntryId(RING_A.id);
  await store.addEquipmentByEntryId(RING_B.id);
  const c = await store.addEquipmentByEntryId(RING_C.id);
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.equal(c.replaced, "Magician's Ring (paragon tier)");
  assert.deepEqual(slots(store), ['Eladrin Ring of Passage:ring', "Magician's Ring:carried", 'Ring of Retreat:ring2']);
});

test('Ring 2 is skipped when it is already worn: the arrival competes for Ring 1', async () => {
  const store = await wizard();
  store.setSelectedEquipment([
    { ...RING_B, magicItemType: 'Ring', equippedSlot: 'ring2' },
  ]);
  const a = await store.addEquipmentByEntryId(RING_A.id);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(slots(store), ["Magician's Ring:ring", 'Ring of Retreat:ring2']);
});
