/**
 * 0.8.345 — an Elf's race picks resolve and leave nothing the badge can count (tracker fC0MPI4bb98VNHx0rOoJ:
 * "When selecting elf it provides a few options, but when they are selected it says there is an error that there is
 * 'one remaining selection' but there are no further selections possible").
 *
 * The Elf's data (Dragon-era subraces): a +2 Intelligence-or-Wisdom pick, and an "Elf Subrace" pick (Standard Elf
 * Racial Traits / Wild Elf / Wood Elf) whose Wood Elf and Wild Elf answers each open two either-or racial-trait picks
 * ("ID_FMP_RACIAL_TRAIT_3966|ID_FMP_RACIAL_TRAIT_359"). This pins what the store and the pending classifier do with the
 * whole chain — every one of them resolves, under the keys the picker writes — so a stuck badge from here on is the
 * picker's own doing (and 0.8.345's picker now says in place when a list comes back empty, and stops counting it).
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const ELF = 'ID_FMP_RACE_4';
const RANGER = 'ID_FMP_CLASS_5';
const SUBRACE_PICK = 'ID_DRU_RACIAL_TRAIT_004';
const WOOD_ELF = 'ID_FMP_SUBRACE_59';
const STANDARD_ELF = 'ID_DRU_SUBRACE_03';

async function elf() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(ELF);
  await store.setClass(RANGER);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  const pending = usePendingSelections();
  const racePending = () => pending.pendingItems.value.filter((p: Any) => !p.optional && pending.stepForPending(p).id === 'race');
  return { store, racePending };
}

const settle = async (store: Any) => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 50)); store.recompute(); };

test('Elf → Wood Elf: the ability pick, the subrace pick and both either-or trait picks resolve; the Race step counts none', async () => {
  const { store, racePending } = await elf();
  assert.deepEqual(racePending().map((p: Any) => p.selectionType).sort(), ['Race Ability Bonus', 'Racial Trait']);
  await store.resolveChoice(`Race Ability Bonus:${ELF}`, 'Wisdom');
  await store.resolveChoice(`Racial Trait:${SUBRACE_PICK}`, WOOD_ELF);
  await settle(store);
  const nested = (store.pendingSelections as Any[]).filter(s => s.sourceEntryId === WOOD_ELF);
  assert.equal(nested.length, 2, 'Wood Elf opens two either-or trait picks');
  assert.equal(racePending().length, 2, 'the two nested picks are the ones left');
  for (const s of nested) {
    // Two same-type selects from one source: the picker keys them by category (InlineChoices needsDisambig).
    await store.resolveChoice(`Racial Trait:${WOOD_ELF}:${s.category}`, String(s.category).split('|')[0]);
  }
  await settle(store);
  assert.deepEqual(racePending(), [], `still counted: ${JSON.stringify(racePending())}`);
});

test('Elf → Standard Elf Racial Traits: no nested picks; the Race step counts none once the two picks are answered', async () => {
  const { store, racePending } = await elf();
  await store.resolveChoice(`Race Ability Bonus:${ELF}`, 'Intelligence');
  await store.resolveChoice(`Racial Trait:${SUBRACE_PICK}`, STANDARD_ELF);
  await settle(store);
  assert.equal((store.pendingSelections as Any[]).filter(s => s.sourceEntryId === STANDARD_ELF).length, 0);
  assert.deepEqual(racePending(), [], `still counted: ${JSON.stringify(racePending())}`);
});

test('a choice the picker reports unanswerable (empty option list) is not counted', async () => {
  const { store, racePending } = await elf();
  await store.resolveChoice(`Race Ability Bonus:${ELF}`, 'Wisdom');
  await settle(store);
  assert.deepEqual(racePending().map((p: Any) => p.selectionType), ['Racial Trait']);
  store.setChoiceUnanswerable(`Racial Trait:${SUBRACE_PICK}`, true);
  assert.deepEqual(racePending(), []);
  store.setChoiceUnanswerable(`Racial Trait:${SUBRACE_PICK}`, false);
  assert.deepEqual(racePending().map((p: Any) => p.selectionType), ['Racial Trait']);
});
