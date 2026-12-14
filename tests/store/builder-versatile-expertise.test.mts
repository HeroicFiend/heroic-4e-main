/**
 * Versatile Expertise's implement half reaches the card.
 *
 * (tracker yoIqs4YskfjEoQUlpLrn): level-1 human cleric, Wis 16,
 * Versatile Expertise (Mace + Holy Symbol), holy symbol equipped — Lance of
 * Faith and Turn Undead read +3 where +4 is right, while the mace half of the
 * same feat paid out.
 *
 * The feat's chosen rows DO carry their buckets ("Mace group:attack" and
 * "holy symbol implement:attack" — checked here so a data change is caught).
 * What was missing was the held implement's TYPE: ID_FMP_GEAR_27 "Holy
 * Symbol" is a gear row with implementGroup, implementEquiv and
 * magicItemType all null, so the wield carried no type and the typed bucket
 * failed closed.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

async function seatCleric() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1,
    classInternalId: 'ID_FMP_CLASS_2',   // Cleric
    raceInternalId: 'ID_FMP_RACE_7',     // Human
    baseAbilities: { Str: 10, Con: 12, Dex: 10, Int: 10, Wis: 16, Cha: 14 },
    resolvedChoices: {
      'Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Weapon Group':
        'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(MACE)',
      'Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Implement':
        'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(HOLY_SYMBOL)',
    },
    trainedSkills: [],
    selectedEquipment: [
      { id: 'ba223699-b1d6-4eec-90ee-b3cc00b438d6', internalId: 'ID_FMP_GEAR_27', name: 'Holy Symbol', equippedSlot: 'implement' },
    ],
    selectedFeats: [
      { internalId: 'ID_FMP_FEAT_2785', id: '28cb49f3-3522-44a0-8ff0-cf66dd77eb39', name: 'Versatile Expertise' },
    ],
    selectedPowers: {},
  }, 'versatile expertise', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await new Promise(r => setTimeout(r, 2500));
  store.recompute();
  return store;
}

test('both halves of the feat stamp their bucket', async () => {
  const store = await seatCleric();
  const buckets = store.context.statBonuses;
  assert.ok(buckets.get('Mace group:attack')?.length, 'the weapon half');
  assert.ok(buckets.get('holy symbol implement:attack')?.length, 'the implement half');
});

test('the held holy symbol carries its implement type', async () => {
  const store = await seatCleric();
  const impl = store.context.equipment?.implement as
    { name?: string; implementType?: string; implementTypes?: string[] } | undefined;
  assert.ok(impl, 'the holy symbol is the implement in hand');
  assert.equal(impl!.implementType, 'holy symbol',
    'the gear row names no group — the type is read off the name');
});
