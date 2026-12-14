/**
 * Migration 096 (applied to prod 2026-11-12) — (tracker YHOO8fLh1P5oWY97xtm8): "Kusari-gama is not an option
 * in the kensei weapon focus list".
 *
 * Kensei Focus is a pick over one element per weapon, and the list was the 84 weapons the Character Builder knew. The
 * migration adds an element for each of the 22 melee weapons that had none. A Kensei asks for its focus, the options
 * prod serves include the Kusari-gama, and choosing it stamps the same bucket a Longsword's element stamps for a
 * longsword: +1 "Kusari-gama,weapon:attack".
 *
 * Run: npm run test:store   (fixtures recorded from prod with RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const HUMAN = 'ID_FMP_RACE_7';
const FIGHTER = 'ID_FMP_CLASS_3';
const KENSEI = 'ID_FMP_PARAGON_PATH_21';
const KENSEI_FOCUS = 'ID_FMP_CLASS_FEATURE_452';
const FOCUS_KUSARI_GAMA = 'ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_KUSARI_GAMA';
const FOCUS_LONGSWORD = 'ID_INTERNAL_CLASS_FEATURE_KENSEI_FOCUS_LONGSWORD';

const settle = async (store: Any) => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 50)); store.recompute(); };

async function kensei() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HUMAN);
  await store.setClass(FIGHTER);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.setLevel(11);
  await store.setParagonPath(KENSEI);
  await settle(store);
  const pending = usePendingSelections();
  const focus = pending.pendingItems.value.find((p: Any) => p.sourceEntryId === KENSEI_FOCUS);
  return { store, pending, focus };
}

const bucket = (store: Any, re: RegExp) => [...store.context.statBonuses.keys()].filter((k: string) => re.test(k));

test('the Kensei\'s focus list offers the Kusari-gama (and the 21 other weapons the list lacked)', async () => {
  const { focus } = await kensei();
  assert.ok(focus, 'the Kensei asks for its focus weapon');
  const res = await fetch(`/api/interpreter/category-options/${KENSEI_FOCUS}`);
  const { options } = await res.json() as { options: { internalId: string; name: string }[] };
  const added = options.filter(o => o.internalId.startsWith('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_')).map(o => o.name.replace(/^Kensei Focus /, ''));
  assert.equal(added.length, 22, added.join(' | '));
  for (const w of ['Kusari-gama', 'Lance', 'Pike', 'Short Spear', 'Light Mace', 'Serrated Pick', 'Zadatl', 'Blade of Chaos']) assert.ok(added.includes(w), w);
  assert.equal(options.length, 106);
});

test('choosing the Kusari-gama stamps +1 to attack rolls with it, as the Longsword\'s element does for a longsword', async () => {
  const { store, pending, focus } = await kensei();
  assert.ok(focus);
  await store.resolveChoice(`${focus.selectionType}:${focus.sourceEntryId}`, FOCUS_KUSARI_GAMA);
  await settle(store);
  assert.equal(pending.pendingItems.value.find((p: Any) => p.sourceEntryId === KENSEI_FOCUS), undefined, 'answered: no longer pending');
  const keys = bucket(store, /kusari-gama,weapon:attack/i);
  assert.equal(keys.length, 1, `buckets: ${bucket(store, /weapon:attack/i).join(' | ')}`);
  const total = (store.context.statBonuses.get(keys[0]) as Any[]).reduce((n, b) => n + Number(b.value ?? 0), 0);
  assert.equal(total, 1);

  await store.resolveChoice(`${focus.selectionType}:${focus.sourceEntryId}`, FOCUS_LONGSWORD);
  await settle(store);
  assert.equal(bucket(store, /kusari-gama,weapon:attack/i).length, 0, 'the pick moved');
  assert.equal(bucket(store, /longsword,weapon:attack/i).length, 1);
});
