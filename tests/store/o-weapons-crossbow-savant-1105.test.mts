/**
 * 0.8.351 O-WEAPONS item 5 — Crossbow Savant's range on the sheet's weapon row.
 *
 * Prod ID_FMP_CLASS_FEATURE_947 (read 2026-11-05): "You add 5 squares to the normal range of any crossbow you wield and 10
 * squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor
 * property as having the load free property instead." The delve applied it since 0.8.348; the sheet's weapon rows (the
 * custom print sheet, `useWeaponRows`) printed the crossbow's own 15/30.
 *
 * Through the REAL builder store, usePowerMath and useWeaponRows: a crossbow in the main hand prints 15/30 without the
 * feature and 20/40 with the flags read from the feature's prod text (the same reader the delve uses).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/o-weapons-crossbow-savant-1105.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

const MONK = 'ID_FMP_CLASS_362';
const CROSSBOW = { id: 'caec7d38-a79e-40ed-bb9b-ecdff81bb3ce', internalId: 'ID_FMP_WEAPON_38', name: 'Crossbow', weaponGroup: 'Crossbow', handsRequired: 'Two-Handed', weaponProperties: 'Load Minor' };
const CROSSBOW_FIELDS = { Range: '15/30', Group: 'Crossbow', 'Hands Required': 'Two-Handed', Properties: 'Load Minor' };
const SAVANT = 'You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.';

async function freshStore(classId: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: any = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  store.recompute();
  return store;
}

const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 5000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

test("the sheet's crossbow row: 15/30, and 20/40 under Crossbow Savant (the delve's +5/+10)", async () => {
  const store = await freshStore(MONK);
  store.setSelectedEquipment([{ ...CROSSBOW, equippedSlot: 'mainHand' }]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const { useWeaponRows } = await import('../../packages/client/src/composables/useWeaponRows.js');
  const { weaponFlagsFromTexts } = await import('../../packages/client/src/utils/weaponRangeFlags.js');
  const { ref } = await import('vue');
  const flags = ref<string[]>([]);
  const scope = effectScope();
  const out: any = scope.run(() => {
    const pm = usePowerMath();
    const rows = useWeaponRows({ powerMath: pm, basicPower: () => null, itemFields: id => (id === CROSSBOW.id || id === CROSSBOW.internalId ? CROSSBOW_FIELDS : null), weaponFlags: () => flags.value, deps: () => flags.value.join('|') });
    return { pm, rows };
  });
  try {
    const row = () => out.rows.rows.value.find((r: any) => /crossbow/i.test(r.name));
    await eventually(() => row()?.range ? true : null);
    assert.equal(row()?.range, '15/30', `the crossbow's own range: ${JSON.stringify(out.rows.rows.value)}`);
    flags.value = weaponFlagsFromTexts([SAVANT]);
    assert.deepEqual(flags.value, ['weaponRange:crossbow:5:10', 'offHandWeapon:hand crossbow', 'weaponLoad:crossbow:free']);
    await eventually(() => row()?.range === '20/40' ? true : null);
    assert.equal(row()?.range, '20/40', 'Crossbow Savant: +5 normal, +10 long');
  } finally { scope.stop(); }
});
