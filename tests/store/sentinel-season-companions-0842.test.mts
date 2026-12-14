/**
 * 0.8.342 (jRJcBTQw0OEuql4HiEsh): "Sentinel gets extra at wills" — a Druid of the Wastes with a wolf, a
 * bear AND the living zephyr, and both Animal Attack at-wills.
 *
 * The Sentinel's Animal Companion feature grants the Wolf Companion feature under "requires Druid of Spring" and the
 * Bear Companion under "requires Druid of Summer"; each offers a one-creature "Beast Companion Type" pick. The player
 * read Spring and Summer before settling on the Wastes, and both picks stayed applied: the season change cannot prune
 * them (the creature features hang off Animal Companion, not off the season), and the store's orphan test only asked
 * whether the pick's source sat in a loaded bundle — it does, the class bundle carries all three.
 *
 * Drives the real builder store through the reporter's clicks. Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const SENTINEL = 'ID_FMP_CLASS_779';
const SEASON = 'Trait Package:ID_WOG_SENTINEL_CLASS_FEATURE_0';
const SPRING = 'ID_WOG_SENTINEL_TRAIT_PACKAGE_1';
const SUMMER = 'ID_WOG_SENTINEL_TRAIT_PACKAGE_2';
const WASTES = 'ID_FMP_TRAIT_PACKAGE_972';
const WOLF = 'ID_WOG_COMPANION_1';
const BEAR = 'ID_WOG_COMPANION_2';
const settle = (ms = 900) => new Promise(r => setTimeout(r, ms));

async function sentinel() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(SENTINEL);
  store.setLevel(4);
  store.recompute();
  await settle();
  return store;
}

async function pick(store: any, key: string, id: string) {
  await store.resolveChoice(key, id);
  store.recompute();
  await settle();
  store.recompute();
}

async function pickSeasonAndCreature(store: any, season: string, creature: string) {
  await pick(store, SEASON, season);
  const sel = store.pendingSelections.find((s: any) => s.selectionType === 'Companion');
  assert.ok(sel, `${season} offers its creature pick`);
  await pick(store, sel.key ?? `${sel.selectionType}:${sel.sourceEntryId}`, creature);
}

const creatures = (store: any) => [...store.grantedIds].filter((id: string) =>
  /^ID_WOG_COMPANION_\d$|^ID_WOG_ANIMAL_ATTACK_\d$|^ID_FMP_ASSOCIATE_64$/.test(id)).sort();

test('reading Spring and Summer before choosing the Wastes leaves only the living zephyr', async () => {
  const store = await sentinel();
  await pickSeasonAndCreature(store, SPRING, WOLF);
  assert.deepEqual(creatures(store), ['ID_WOG_ANIMAL_ATTACK_1', WOLF], 'Spring: the wolf and its attack');
  await pickSeasonAndCreature(store, SUMMER, BEAR);
  assert.deepEqual(creatures(store), ['ID_WOG_ANIMAL_ATTACK_2', BEAR], 'Summer: the bear alone — the wolf went with Spring');
  await pick(store, SEASON, WASTES);
  assert.deepEqual(creatures(store), ['ID_FMP_ASSOCIATE_64'], 'Wastes: the living zephyr alone');
  assert.ok(!store.grantedIds.has('ID_WOG_ANIMAL_ATTACK_1') && !store.grantedIds.has('ID_WOG_ANIMAL_ATTACK_2'),
    'no wolf or bear at-will on the sheet');
});

test('the earlier picks are remembered: going back to Spring brings the wolf back', async () => {
  const store = await sentinel();
  await pickSeasonAndCreature(store, SPRING, WOLF);
  await pick(store, SEASON, WASTES);
  assert.ok(!store.grantedIds.has(WOLF));
  await pick(store, SEASON, SPRING);
  assert.deepEqual(creatures(store), ['ID_WOG_ANIMAL_ATTACK_1', WOLF]);
});
