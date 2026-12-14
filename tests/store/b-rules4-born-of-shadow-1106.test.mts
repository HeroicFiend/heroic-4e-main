/**
 * 0.8.353 (B-RULES4 item 7; owed from B-RULES3 item 1): Born of Shadow on a character of its own.
 *
 * Prod ID_FMP_FEAT_3559 (read Nov 6): "Your origin changes to shadow, and you gain a +1 bonus to saving throws while you
 * are in dim light or darkness." Its rules drop ID_FMP_RACIAL_TRAIT_1139 (Immortal Origin) and ID_FMP_RACIAL_TRAIT_641
 * (Fey Origin) — two ungated named drops (prod entry-bundle, Nov 6). B-RULES3's reader (shared/rules/elementDrops) was
 * tested only through Templar's Domain. Here an eladrin fighter (Fey Origin) takes it: the builder, the stamp and the
 * delve seat lose Fey Origin; without the feat it stays.
 *
 * Also the sweep B-RULES3 left open: a `drop` gated on `requires` — 0 in the local compendium (7 drops in all: 2 named,
 * 5 `select` drops), and the 7 holders' prod bundles carry none either (Nov 6). Nothing to read.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules4-born-of-shadow-1106.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};
const BORN_OF_SHADOW = { internalId: 'ID_FMP_FEAT_3559', name: 'Born of Shadow', id: 'ID_FMP_FEAT_3559' };
const FEY_ORIGIN = 'ID_FMP_RACIAL_TRAIT_641';
const eladrin = (feats: Any[]) => ({
  version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_3',
  baseAbilities: { Str: 16, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 8 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: feats, selectedPowers: {}, selectedEquipment: [],
});

async function seat(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(structuredClone(payload), 'b-rules4 born of shadow', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  const feats = payload.selectedFeats as Any[];
  for (let i = 0; i < 60 && feats.length && !store.grantedIds.has(feats[0].internalId); i++) { await new Promise(r => setTimeout(r, 50)); store.recompute(); }
  store.recompute();
  return store;
}

test('an eladrin fighter: Fey Origin before Born of Shadow, gone after (builder)', async () => {
  const before = await seat(eladrin([]));
  assert.ok(before.grantedIds.has(FEY_ORIGIN), 'an eladrin has Fey Origin');
  const after = await seat(eladrin([BORN_OF_SHADOW]));
  assert.ok(after.grantedIds.has('ID_FMP_FEAT_3559'), 'the feat is taken');
  assert.ok(!after.grantedIds.has(FEY_ORIGIN), 'Fey Origin is dropped');
  assert.ok(!after.grantedNames.has('Fey Origin'), '…and its name');
  assert.ok(after.context.droppedIds.has(FEY_ORIGIN), 'the drop is recorded');
});

test('…the stamp and the delve seat carry no Fey Origin after the feat', async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources } = await import('../../packages/client/src/proving/heroSetup.js');
  const plain: Any = await deriveCharacterSnapshot(eladrin([]));
  const plainSources = await loadHeroSources(plain.payload, 1);
  assert.ok(plainSources.features.some((f: Any) => f.name === 'Fey Origin'), "the plain eladrin's seat has Fey Origin");
  const taken: Any = await deriveCharacterSnapshot(eladrin([BORN_OF_SHADOW]));
  assert.equal(taken.status, 'resolved');
  const sources = await loadHeroSources(taken.payload, 1);
  assert.ok(!sources.features.some((f: Any) => f.id === FEY_ORIGIN || f.name === 'Fey Origin'), 'no Fey Origin on the seat');
  assert.ok(sources.features.some((f: Any) => f.name === 'Born of Shadow'), 'the feat is on the seat');
  assert.ok(!JSON.stringify(taken.stamp).includes('Fey Origin'), 'the stamp names no Fey Origin');
});
