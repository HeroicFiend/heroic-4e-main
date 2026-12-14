/**
 * The coin ledger survives a round trip — including deleting the last entry.
 *
 * A user (jGBVebglwiJNd88tKH9h) asked for coins on the sheet. The first
 * cut spread-omitted `coinLedger` while it was empty, which is exactly wrong
 * for a cloud doc written with merge:true — a key left out of the payload
 * keeps whatever the doc already holds, so deleting the LAST entry saved a
 * payload with no coinLedger key at all and the entry came back on reload.
 * `startingGoldMode` had the same shape and is fixed with it.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

async function seat() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_7',
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 18 },
    resolvedChoices: {}, trainedSkills: [], selectedEquipment: [],
    selectedFeats: [], selectedPowers: {},
  }, 'coins', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  return store;
}

test('an empty ledger is written as [], not left out of the payload', async () => {
  const store = await seat();
  const payload = store.serializePayload();
  assert.ok('coinLedger' in payload, 'the key must always be present (merge:true)');
  assert.deepEqual(payload.coinLedger, []);
  assert.ok('startingGoldMode' in payload, 'same shape, same fix');
  // A payload saved without the field (every pre-0.8.317 save) keeps the
  // site standard it always had.
  assert.equal(payload.startingGoldMode, 'standard');
});

test('a fresh character saves its starting-gold default resolved at the level it is saved at', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  assert.equal(store.startingGoldMode, null, 'never saved: no mode yet');
  assert.equal(store.serializePayload().startingGoldMode, 'standard', 'level 1 resolves to the site standard');
  store.setLevel(25);
  assert.equal(store.effectiveStartingGoldMode, 'dmg1');
  const payload = store.serializePayload();
  assert.equal(payload.startingGoldMode, 'dmg1', 'created at 25: the DMG package, written as such');

  // Once saved, a level change never moves the budget.
  const reloaded = await seat();
  await reloaded.restoreFromPayload({ ...payload, classInternalId: 'ID_FMP_CLASS_7' }, 'coins', null);
  assert.equal(reloaded.startingGoldMode, 'dmg1');
  const low = await seat();
  assert.equal(low.startingGoldMode, 'standard');
  low.setLevel(2);
  assert.equal(low.effectiveStartingGoldMode, 'standard', 'a saved level-1 character does not jump to DMG on level-up');
});

test('add, add, delete the last one — the delete is in the payload and survives a reload', async () => {
  const store = await seat();
  store.addCoinTxn({ gp: 120 }, 'dragon hoard');
  store.addCoinTxn({ gp: -3, sp: -5 }, 'inn');
  assert.equal(store.coinLedger.length, 2);
  assert.equal(store.purse.ledger.gp, 117);

  store.removeCoinTxn(1);
  assert.equal(store.coinLedger.length, 1, 'one entry removed, by position');
  const payload = store.serializePayload();
  assert.equal((payload.coinLedger as unknown[]).length, 1,
    'the payload carries the SHORTER list, so the merge writes the deletion');

  const reloaded = await seat();
  await reloaded.restoreFromPayload(payload, 'coins', null);
  assert.equal(reloaded.coinLedger.length, 1);
  assert.equal(reloaded.coinLedger[0].note, 'dragon hoard');
  assert.equal(reloaded.purse.ledger.gp, 120);
});

test('deleting the ONLY entry still writes an empty list', async () => {
  const store = await seat();
  store.addCoinTxn({ sp: 4 }, 'tip');
  store.removeCoinTxn(0);
  const payload = store.serializePayload();
  assert.deepEqual(payload.coinLedger, [], 'not omitted — the doc must be told it is empty now');

  const reloaded = await seat();
  await reloaded.restoreFromPayload(payload, 'coins', null);
  assert.equal(reloaded.coinLedger.length, 0);
});

test('two entries in the same millisecond delete one at a time', async () => {
  const store = await seat();
  // addCoinTxn stamps Date.now(); inside one tick both share a timestamp.
  store.addCoinTxn({ gp: 1 }, 'first');
  store.addCoinTxn({ gp: 2 }, 'second');
  store.removeCoinTxn(0);
  assert.equal(store.coinLedger.length, 1, 'position, not timestamp');
  assert.equal(store.coinLedger[0].note, 'second');
});

test('an out-of-range removal is a no-op', async () => {
  const store = await seat();
  store.addCoinTxn({ gp: 1 }, 'only');
  store.removeCoinTxn(7);
  store.removeCoinTxn(-1);
  assert.equal(store.coinLedger.length, 1);
});

test('nothing in the payload is undefined (Firestore refuses it)', async () => {
  const store = await seat();
  store.addCoinTxn({ gp: 5 });            // no note
  store.addCoinTxn({ cp: 7 }, '   ');     // blank note
  const rows = (store.serializePayload().coinLedger as Array<Record<string, unknown>>);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(!('note' in row) || typeof row.note === 'string');
    for (const v of Object.values(row.delta as Record<string, unknown>)) {
      assert.equal(typeof v, 'number');
    }
  }
});
