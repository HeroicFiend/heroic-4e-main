/**
 * 0.8.362 (C1KXpVa5 — "Problems with Ki Focus"): the reporter's hybrid executioner|paladin, proficient with ki focuses and
 * attuned, holds a Soul Siphon Ki Focus (+3) and a Rapier with Rubicant Blade +2. The ki focus row was saved with no
 * enhancement (an imported row carries only the item's id and name, and the equipment heal never filled the number),
 * so:
 *  - the implement powers took +0 enhancement (attack and damage);
 *  - the weapon powers compared the focus's "+0" with the blade's +2 and kept the blade;
 *  - and Ki Focus Expertise's weapon half never paid on a weapon power (tests/unit/ki-focus-expertise-weapon-1129).
 * Here, through the real store and power math (a monk with an Abduction Ki Focus +2 whose row lacks its number):
 *  1. the implement context and the weapon contexts read the focus's printed Enhancement line (+2), the weapon draws on
 *     it and is marked as made using the ki focus (`withImplementTypes`);
 *  2. the store's equipment heal writes the focus's enhancement onto the row, so the table and the delve (which read the
 *     saved row) get it too.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/ki-focus-enhancement-1129.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

const MONK = 'ID_FMP_CLASS_362';
const KI_FOCUS_NO_NUMBER = { id: '7cab2dc4-0090-426b-b486-d1dbf1995d02', internalId: 'ID_FMP_MAGIC_ITEM_8691', name: 'Abduction Ki Focus +2', magicItemType: 'Ki Focus', acquiredFree: true };

async function freshMonk() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: any = useBuilderV3Store();
  await store.init();
  await store.setClass(MONK);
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

test('a ki focus saved without its number: the implement and the weapon both get its printed +2', async () => {
  const store = await freshMonk();
  store.setSelectedEquipment([{ ...KI_FOCUS_NO_NUMBER, equippedSlot: 'implement' }]);
  store.recompute();
  assert.equal(store.kiFocusAttuned, true, 'a monk is attuned by default');
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: any = scope.run(() => usePowerMath());
  try {
    await eventually(() => pm.implement.value && pm.kiFocusDrawn.value ? true : null);
    assert.equal(pm.implement.value?.enhancement, 2, 'implement powers: the focus\'s +2 (was +0)');
    assert.equal(pm.kiFocusDrawn.value?.enhancement, 2, 'weapon powers draw on the focus (it read as +0 before)');
    assert.equal(pm.weapon.value?.enhancement, 2);
    assert.deepEqual(pm.weapon.value?.withImplementTypes, ['ki focus'], 'the weapon attack is made using the ki focus');
    store.setKiFocusAttuned(false);
    store.recompute();
    await eventually(() => pm.kiFocusDrawn.value === null ? true : null);
    assert.equal(pm.weapon.value?.withImplementTypes, undefined, 'turned off: the weapon is on its own');
  } finally { scope.stop(); }
});

test('the equipment heal writes the focus\'s enhancement onto the saved row', async () => {
  const store = await freshMonk();
  store.setSelectedEquipment([{ ...KI_FOCUS_NO_NUMBER, equippedSlot: 'implement' }]);
  store.recompute();
  await store.retryEquipmentRules();
  const row = store.selectedEquipmentList.find((e: any) => e.internalId === 'ID_FMP_MAGIC_ITEM_8691');
  assert.equal(row?.enhancement, 2, JSON.stringify(store.equipmentWarnings));
});
