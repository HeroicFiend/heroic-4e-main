/**
 * 0.8.351 (B-RULES2, decision 13 — RAW): ki focus attunement needs ki focus proficiency.
 *   - A fighter (no ki focus proficiency) with a +2 ki focus: the attune toggle is refused (setKiFocusAttuned → false),
 *     the weapon keeps its own +0, and the hint names the feats that grant the proficiency.
 *   - A monk drawing on the focus: usePowerMath reports the focus it draws on (`kiFocusDrawn`), and the sheet's line
 *     carries the focus's printed Critical with its dice.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules2-ki-focus-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

const MONK = 'ID_FMP_CLASS_362';
const FIGHTER = 'ID_FMP_CLASS_3';
const QUARTERSTAFF = { id: 'e0342d82-3b5c-4eb3-a947-bc3c6cc39a62', internalId: 'ID_FMP_WEAPON_10', name: 'Quarterstaff', weaponGroup: 'Staff', handsRequired: 'Two-Handed' };
const KI_FOCUS = { id: '7cab2dc4-0090-426b-b486-d1dbf1995d02', internalId: 'ID_FMP_MAGIC_ITEM_8691', name: 'Abduction Ki Focus +2', magicItemType: 'Ki Focus', itemSlot: 'Ki Focus', enhancement: 2 };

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

test('a fighter without ki focus proficiency: the attune toggle is refused, the staff keeps +0, the hint names the feats', async () => {
  const store = await freshStore(FIGHTER);
  assert.equal(store.kiFocusProficiency, false, `no ki focus proficiency: ${store.proficiencies.join(', ')}`);
  store.setSelectedEquipment([{ ...QUARTERSTAFF, equippedSlot: 'mainHand' }, { ...KI_FOCUS, equippedSlot: 'implement' }]);
  store.recompute();
  assert.equal(store.kiFocusAttuned, false);
  assert.equal(store.setKiFocusAttuned(true), false, 'refused');
  assert.equal(store.kiFocusAttuned, false);
  assert.notEqual(store.serializePayload().kiFocusAttunement, true, 'nothing written');
  // A save from before 0.8.351 with the box ticked is no longer honoured.
  store.kiFocusAttunement = true;
  store.recompute();
  assert.equal(store.kiFocusAttuned, false, 'an old ticked box without proficiency: off (RAW)');
  const { kiFocusProficiencyHint } = await import('../../packages/client/src/utils/kiFocusAttunement.js');
  assert.match(kiFocusProficiencyHint(), /Master of the Fist/);
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: any = scope.run(() => usePowerMath());
  try {
    await eventually(() => /Quarterstaff/.test(pm.weapon.value?.name ?? '') ? true : null);
    assert.equal(pm.weapon.value?.enhancement ?? 0, 0, 'the staff keeps its own +0');
    assert.equal(pm.kiFocusDrawn.value, null);
  } finally { scope.stop(); }
});

test('a monk drawing on the ki focus: the sheet names the focus and its critical dice', async () => {
  const store = await freshStore(MONK);
  store.setSelectedEquipment([{ ...QUARTERSTAFF, equippedSlot: 'mainHand' }, { ...KI_FOCUS, equippedSlot: 'implement' }]);
  store.recompute();
  assert.equal(store.setKiFocusAttuned(true), true);
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const { kiFocusCritLine } = await import('../../packages/client/src/utils/kiFocusAttunement.js');
  const scope = effectScope();
  const pm: any = scope.run(() => usePowerMath());
  try {
    await eventually(() => pm.kiFocusDrawn.value ? true : null);
    assert.equal(pm.kiFocusDrawn.value?.name, 'Abduction Ki Focus +2');
    assert.equal(pm.kiFocusDrawn.value?.enhancement, 2);
    // The monk's main hand is its Monk Unarmed Strike (the store puts it there for a monk); the focus lends it its +2.
    assert.equal(pm.kiFocusDrawn.value?.weaponName, 'Monk Unarmed Strike');
    // The line the weapon cards get (useSheetPowerCards kiFocusCritLines), with the Ineffable Secret's printed line.
    const line = kiFocusCritLine({ ...pm.kiFocusDrawn.value, enhancement: 3 }, '+3d10 necrotic damage');
    assert.match(line.text, /^\+3d10 necrotic damage \(3d10 at \+3\) — your ki focus's critical dice, in place of the Monk Unarmed Strike's\.$/);
    assert.match(kiFocusCritLine(pm.kiFocusDrawn.value, null).text, /\+2d6 damage \(no Critical line printed/);
    store.setKiFocusAttuned(false);
    store.recompute();
    await eventually(() => pm.kiFocusDrawn.value === null ? true : null);
    assert.equal(pm.kiFocusDrawn.value, null, 'turned off: no focus drawn');
  } finally { scope.stop(); }
});
