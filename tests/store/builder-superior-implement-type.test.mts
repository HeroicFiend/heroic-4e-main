/**
 * A superior implement is still an implement of its type (ceFvkOlblAbDqvSUzyvm, 0.8.326): a
 * druid's Farseeing totem was flagged "not proficient" on the Gear step. The Superior Implement Training feat
 * reads "You can use a single superior implement of your choice. The implement must be of a type you are
 * already able to use" (PHB3) — the feat is what unlocks the implement's PROPERTIES (the workup already gates
 * Deadly/Distant on it), so a character who wields totems uses it as a plain totem. The slot says so in a note
 * instead of the red warning. Real store, real class grants.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const DRUID = 'ID_FMP_CLASS_126';
const FIGHTER = 'ID_FMP_CLASS_3';

async function verdict(classId: string, feats: string[] = []) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  store.recompute();
  if (feats.length) store.selectedFeatList = feats.map((name, i) => ({ id: `f${i}`, internalId: `F${i}`, name }));
  const { useEquipmentProficiency } = await import('../../packages/client/src/composables/useEquipmentProficiency.js');
  const { checkProficiency } = useEquipmentProficiency();
  // The saved row shape: a superior implement row carries its internal id and Group, no category.
  return checkProficiency({
    name: 'Farseeing totem', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_116', weaponGroup: 'Totem', equippedSlot: 'offHand',
  });
}

test('a druid wields the Farseeing totem as a totem: usable, with a note about its properties', async () => {
  const v = await verdict(DRUID);
  assert.equal(v.proficient, true, v.reason);
  assert.match(v.note ?? '', /Works as a totem\. Its properties need Superior Implement Training \(Farseeing totem\)/);
});

test('with the feat the note goes away', async () => {
  const v = await verdict(DRUID, ['Superior Implement Training (Farseeing totem)']);
  assert.equal(v.proficient, true);
  assert.equal(v.note, undefined);
});

test('a fighter, who wields no totems, still gets the warning', async () => {
  const v = await verdict(FIGHTER);
  assert.equal(v.proficient, false);
  assert.match(v.reason, /Requires Superior Implement Training \(Farseeing totem\)/);
});
