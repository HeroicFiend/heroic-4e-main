/**
 * 0.8.353 (lane U-VERIFY-DELVE, O-ITEMS2's "not driven in a browser" line). In a headless browser the plain sheet of a
 * tester character wearing Bracers of Archery (heroic tier) showed no Item group: no item daily card, no "Magic item
 * dailies: N of M used" line and no "Mark used" toggle. useSheetData builds the 'Item' group (S11 E1, pinned in
 * builder-flows "E1 (lIaMPYTE)"), but useSheetPowerCards' displayPowerGroups — what the Responsive, Classic and Dense sheets
 * render — copied only At-Will / Encounter / Daily / Utility and the features. Now the Item group rides through.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;

async function eventually<T>(fn: () => T | undefined | null, ms = 8000): Promise<T | undefined> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return undefined;
    await new Promise(r => setTimeout(r, 50));
  }
}

test('the sheet\'s displayed power groups carry the Item group (Bracers of Archery\'s daily)', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { effectScope } = await import('vue');
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_3');
  store.setSelectedEquipment([{
    id: '6777f6e9-544f-428a-ae7d-3467876a3483', internalId: 'ID_FMP_MAGIC_ITEM_3181',
    name: 'Bracers of Archery (heroic tier)', equippedSlot: 'arms', magicItemType: 'Arms Slot Item',
  }]);
  store.recompute();
  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const scope = effectScope();
  const cards: Any = scope.run(() => useSheetPowerCards({ manualLoad: true }))!;
  try {
    const item = await eventually(() => cards.displayPowerGroups.value['Item']?.[0]);
    assert.ok(item, `the Item group reaches the sheet (groups: ${Object.keys(cards.displayPowerGroups.value).join(', ')})`);
    assert.equal(item.name, 'Bracers of Archery (heroic tier)');
    assert.equal(item.usage, 'Daily');
    assert.equal(item.id, 'item:6777f6e9-544f-428a-ae7d-3467876a3483:0', 'the table\'s key for the same daily (the toggle marks it)');
    // Unequipped: no Item group.
    store.setSelectedEquipment([{ id: '6777f6e9-544f-428a-ae7d-3467876a3483', internalId: 'ID_FMP_MAGIC_ITEM_3181', name: 'Bracers of Archery (heroic tier)', magicItemType: 'Arms Slot Item' }]);
    const gone = await eventually(() => (cards.displayPowerGroups.value['Item'] ? null : true));
    assert.ok(gone, 'an unequipped item grants no Item group');
  } finally { scope.stop(); }
});
