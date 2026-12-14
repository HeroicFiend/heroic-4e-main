/**
 * 0.8.351 (B-RULES2, decision 12): the coin stash through the real builder store — a stash entry moves coins out of
 * the purse (and out of the weight), the save payload keeps the flag, and a reload reads the same purse and stash.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

async function seat(extra: Record<string, unknown> = {}) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_7',
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 18 },
    resolvedChoices: {}, trainedSkills: [], selectedEquipment: [],
    selectedFeats: [], selectedPowers: {}, startingGold: 5000,
    ...extra,
  }, 'coins', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  return store;
}

test('stash 4,000 gp: carried 1,000 gp (20 lb), stash 4,000 gp, round trip keeps both', async () => {
  const { purseWeight } = await import('../../packages/client/src/utils/inventory.js');
  const store = await seat();
  assert.equal(store.purse.gp, 5000);
  assert.equal(purseWeight(store.purse), 100, 'RAW: 5,000 gold coins weigh 100 lb');
  store.addCoinTxn({ gp: 4000 }, '', { stash: true });
  assert.equal(store.purse.gp, 1000);
  assert.equal(store.purse.stash.gp, 4000);
  assert.equal(purseWeight(store.purse), 20, 'only the carried coins weigh');
  const entry = store.coinLedger[store.coinLedger.length - 1];
  assert.equal(entry.stash, true);
  assert.equal(entry.note, undefined, 'an empty note is omitted, never undefined (Firestore)');

  const payload = store.serializePayload();
  const reloaded = await seat({ coinLedger: payload.coinLedger });
  assert.equal(reloaded.purse.gp, 1000);
  assert.equal(reloaded.purse.stash.gp, 4000);
  // A play entry beside it is still a gain.
  reloaded.addCoinTxn({ gp: 50 }, 'loot');
  assert.equal(reloaded.purse.gp, 1050);
  assert.equal(reloaded.purse.ledger.gp, 50, 'the stash move is not in the "from play" net');
});
