/**
 * 0.8.360 — resistances to one damage type do not add: the highest source applies (interpreter/resistStacking.ts).
 *
 * Found in 0.8.358 beside a user's background ticket and left for a decision: a tiefling from Calimshan read
 * resist 9 fire (the racial 5 and the background's 4, added). Through the real builder store, with prod's own data:
 * the racial resistance is what the character has; Akanûl's benefit, which is printed as an increase to a resistance
 * you already have, still adds.
 *
 * Run: npm run test:store   (fixtures recorded from prod with RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const TIEFLING = 'ID_FMP_RACE_8';
const WIZARD = 'ID_FMP_CLASS_9';
const CALIMSHAN = 'ID_FMP_BACKGROUND_6';
const AKANUL = 'ID_FMP_BACKGROUND_3';

const settle = async (store: Any) => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 50)); store.recompute(); };

async function tiefling() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(TIEFLING);
  await store.setClass(WIZARD);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}
const fire = (store: Any): number => store.context.stats.get('resist:fire') ?? 0;

test('a tiefling from Calimshan has resist 5 fire at level 1, not 9 — and the racial resistance at every tier', async () => {
  const store = await tiefling();
  assert.equal(fire(store), 5, 'the racial resistance alone: 5 + one-half level');
  await store.setBackground(CALIMSHAN);
  await settle(store);
  assert.equal(fire(store), 5, 'Calimshan\'s resist 4 fire is lower: not added');
  store.setLevel(11); await settle(store);
  assert.equal(fire(store), 10, 'racial 10; Calimshan 7');
  store.setLevel(21); await settle(store);
  assert.equal(fire(store), 15, 'racial 15; Calimshan 10');
});

test('the value the sheet and the delve read is the same one', async () => {
  const store = await tiefling();
  await store.setBackground(CALIMSHAN);
  await settle(store);
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const row = useSheetData().resistances.value.find((r: Any) => r.type === 'fire');
  assert.equal(row?.value, 5);
  assert.match(row!.sources, /Fire Resistance \+5/);
  assert.match(row!.sources, /Calimshan Benefit 4 \(lower: not added\)/);
});

test('Akanûl is printed as an increase to a resistance you have: it still adds', async () => {
  const store = await tiefling();
  await store.setBackground(AKANUL);
  await settle(store);
  assert.equal(fire(store), 7, 'racial 5 + Akanûl\'s 2');
  assert.equal(store.context.stats.get('resist:cold'), 2);
});
