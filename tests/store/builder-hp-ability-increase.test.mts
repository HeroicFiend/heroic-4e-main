/**
 * Max HP counts the CURRENT Constitution, including the +1 taken at 4th.
 *
 * (0.8.314 wave): "Hobgoblin Warlock 5, Con raised to 17 at 4th —
 * expected 12 + 17 + 4×5 = 49, the builder shows 48." The store's hpParts
 * passes `context.abilities.Con`, documented as the FINAL score; this runs
 * the real store over the real bundles and pins that the level-4 increase is
 * inside it, so a future ordering change to applyAbilityBonuses cannot put
 * the level-1 score back in the formula without failing here.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

async function seat(payloadExtra: Record<string, unknown>) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 5,
    classInternalId: 'ID_FMP_CLASS_7',       // Warlock — 12 base, 5 per level
    raceInternalId: 'ID_FMP_RACE_22',        // Hobgoblin — +2 Con, +2 Cha
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 12, Wis: 10, Cha: 16 },
    resolvedChoices: {}, trainedSkills: [], selectedEquipment: [],
    selectedFeats: [], selectedPowers: {},
    ...payloadExtra,
  }, 'hp + ability increase', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const conPart = (parts: Array<{ label: string; value: number }>) =>
  parts.find(p => /constitution score/i.test(p.label));

test('without the level-4 increase: the racial +2 is the whole of it', async () => {
  const store = await seat({});
  assert.equal(store.totalAbilities.Con, 16, 'base 14 + racial 2');
  assert.equal(conPart(store.hpParts)?.value, 16, 'the HP line reads the same score');
  assert.equal(store.hp, 12 + 16 + 5 * 4);
});

test('the +1 taken at 4th is in max HP, not only on the ability row', async () => {
  const store = await seat({
    resolvedChoices: {
      'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Con',
      'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Cha',
    },
  });
  assert.equal(store.totalAbilities.Con, 17, 'base 14 + racial 2 + the 4th-level +1');
  assert.equal(conPart(store.hpParts)?.value, 17,
    'the Constitution term of the HP breakdown is the FINAL score');
  assert.equal(store.hp, 49, '12 class base + 17 Con + 4 × 5 per level');
  assert.equal(store.hpParts.reduce((s: number, p: { value: number }) => s + p.value, 0), store.hp);
});

test('an increase granted above the character level does not count yet', async () => {
  const store = await seat({
    resolvedChoices: { 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:0': 'Con' },
  });
  assert.equal(store.totalAbilities.Con, 16);
  assert.equal(store.hp, 12 + 16 + 5 * 4);
});
