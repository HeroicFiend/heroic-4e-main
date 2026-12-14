/**
 * 0.8.351 (H-GIFT2, OWED-1105 item 36): "a second open builder tab can overwrite an accepted gift and nothing
 * re-applies it". The gift's version stamp is the character document's `acceptedGifts` (no builder save writes it)
 * against the payload's `giftsApplied` ledger. Through the REAL builder store and composables/useGiftInbox's
 * reconcileAcceptedGifts:
 *
 *  1. a stale tab's payload (saved over the accept: no row, no ledger) gets the gifted item back — carried, free, its
 *     homebrew entries served from the gift's copy with no pack readable — and the next save keeps row + ledger;
 *  2. a second reconcile adds nothing;
 *  3. a gift the payload saw and the player removed (ledger kept, row gone) is NOT put back;
 *  4. a row from before the ledger (0.8.349) only gets its ledger entry.
 *
 * store.save() needs a signed-in user, which the harness has not: the reconcile's save returns null without throwing,
 * so these read the store's own state and serializePayload() — what the save would write.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const RECORD = {
  campaignId: 'c1',
  itemRef: { packId: 'pkDM', entryId: 'secret', rootId: 'homebrew:pkDM:secret' },
  itemName: 'Blade of Secrets',
  itemFields: { category: 'item', magicItemType: 'Wondrous Item', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: { Property: 'You gain a +2 item bonus to Stealth checks.' }, description: '' },
  itemSnapshot: {
    entries: [{ internalId: 'homebrew:pkDM:secret', name: 'Blade of Secrets', category: 'item', rules: [], specifics: { Property: 'You gain a +2 item bonus to Stealth checks.', '_Homebrew Pack': 'Vault' } }],
    packName: 'Vault',
  },
  acceptedAt: 1000,
};

const BASE = {
  version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_7',
  baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 18 },
  resolvedChoices: {}, trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
};

async function storeWith(payload: Record<string, unknown>) {
  // No pack served: every pack read answers "no such entry", like a DM-only item the player cannot read.
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = { packs: {} };
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { __clearHomebrewCache } = await import('../../packages/client/src/utils/homebrewResolve.js');
  __clearHomebrewCache();
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(structuredClone(payload), 'Ari', 'char1');
  assert.equal(ok, true, `restore failed — ${store.error}`);
  store.charId = 'char1';
  const { reconcileAcceptedGifts } = await import('../../packages/client/src/composables/useGiftInbox.js');
  return { store, reconcileAcceptedGifts };
}

test('a stale tab’s payload gets an accepted gift back, and the save keeps the row and the ledger', async () => {
  const { store, reconcileAcceptedGifts } = await storeWith(BASE);
  const names = await reconcileAcceptedGifts({ g1: RECORD } as Any);
  assert.deepEqual(names, ['Blade of Secrets']);
  const row = store.selectedEquipmentList.find((r: Any) => r.giftId === 'g1');
  assert.ok(row, 'the row is back');
  assert.equal(row.acquiredFree, true);
  assert.equal(row.equippedSlot, undefined, 'carried');
  assert.deepEqual([...store.appliedGiftIds], ['g1']);
  const saved = store.serializePayload();
  assert.deepEqual(saved.giftsApplied, ['g1'], 'the next save writes the ledger');
  assert.ok((saved.selectedEquipment as Any[]).some(r => r.giftId === 'g1'));
  const entries = (saved.homebrewSnapshot?.entries ?? []) as Array<{ internalId: string }>;
  assert.ok(entries.some(e => e.internalId === 'homebrew:pkDM:secret'), 'the item’s entry is served from the gift’s copy and saved');

  assert.deepEqual(await reconcileAcceptedGifts({ g1: RECORD } as Any), [], 'a second reconcile adds nothing');
  assert.equal(store.selectedEquipmentList.filter((r: Any) => r.giftId === 'g1').length, 1);
});

test('a gift the player removed on purpose stays removed; a pre-ledger row only gets its ledger entry', async () => {
  const removed = await storeWith({ ...BASE, giftsApplied: ['g1'] });
  assert.deepEqual(await removed.reconcileAcceptedGifts({ g1: RECORD } as Any), []);
  assert.equal(removed.store.selectedEquipmentList.some((r: Any) => r.giftId === 'g1'), false);

  const old = await storeWith({ ...BASE, selectedEquipment: [{ id: 'homebrew:pkDM:secret', internalId: 'homebrew:pkDM:secret', name: 'Blade of Secrets', giftId: 'g1', acquiredFree: true }] });
  assert.deepEqual(await old.reconcileAcceptedGifts({ g1: RECORD } as Any), []);
  assert.deepEqual([...old.store.appliedGiftIds], ['g1']);
  assert.equal(old.store.selectedEquipmentList.filter((r: Any) => r.giftId === 'g1').length, 1);
});
