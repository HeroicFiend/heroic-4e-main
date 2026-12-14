/**
 * 0.8.349 D-TELE — the sheet's ki focus rule agrees with the delve's (the D-RUNS decision; R4akWkDUfminJdEed57C).
 *
 * Through the REAL builder store and usePowerMath: a monk (ki focus proficiency from the class) with a +2 ki focus in its
 * slot and a mundane quarterstaff — the sheet's weapon line uses the focus's +2 with the toggle untouched (attuned by
 * default, as the delve reads it), and the weapon's own +0 once the toggle is turned off; the save carries the choice
 * (`kiFocusDetuned`) so the delve honours it too.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/d-tele-ki-focus-1103.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

const MONK = 'ID_FMP_CLASS_362';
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

test('a monk\'s +2 ki focus lends the quarterstaff +2 by default; turned off, the staff\'s own +0 — and the save says so', async () => {
  const store = await freshStore(MONK);
  assert.ok(store.proficiencies.some((p: string) => /ki focus/i.test(p)), `the monk is proficient with ki focuses: ${store.proficiencies.join(', ')}`);
  store.setSelectedEquipment([{ ...QUARTERSTAFF, equippedSlot: 'mainHand' }, { ...KI_FOCUS, equippedSlot: 'implement' }]);
  store.recompute();
  assert.equal(store.kiFocusAttuned, true, 'attuned by default');
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: any = scope.run(() => usePowerMath());
  try {
    await eventually(() => pm.weapon.value?.baseName === 'Quarterstaff' || /Quarterstaff/.test(pm.weapon.value?.name ?? '') ? true : null);
    assert.equal(pm.weapon.value?.enhancement, 2, `the ki focus's +2 on the weapon line: ${JSON.stringify(pm.weapon.value)}`);
    assert.match(pm.weapon.value?.name ?? '', /ki focus/i);

    store.setKiFocusAttuned(false);
    store.recompute();
    await eventually(() => pm.weapon.value?.enhancement === 0 ? true : null);
    assert.equal(pm.weapon.value?.enhancement, 0, 'turned off: the staff\'s own +0');
    const saved = store.serializePayload();
    assert.equal(saved.kiFocusDetuned, true, 'the save carries the choice the delve reads');

    store.setKiFocusAttuned(true);
    store.recompute();
    await eventually(() => pm.weapon.value?.enhancement === 2 ? true : null);
    assert.equal(pm.weapon.value?.enhancement, 2, 'turned back on');
  } finally { scope.stop(); }
});
