/**
 * 0.8.351 (B-HBW2, OWED-1105 item 34): healing old path / destiny copies works from a SAVE, not only a live read.
 *
 * 0.8.349 healed a pre-0.8.347 copy (feature ids in its Features box, no `_Template Source`) when its pack was read
 * live. A character's save embeds the copy's bundle as it was (homebrewSnapshot); the delve seat, a reader who cannot
 * open the pack, and the builder before the pack loads all start from that snapshot (seedHomebrewCache), and a seeded
 * bundle was returned as saved — every feature at 21st level, no official power — until the character was re-saved
 * from a live read.
 *  1. Compendium reachable, pack NOT readable: the seeded copy is healed — the seat's loader (loadEntryBundles) and the
 *     builder store see the official destiny's leveled grants and its power; the next save's snapshot names its
 *     template, so it is not inferred again.
 *  2. Compendium unreachable: the copy keeps the grants it was saved with, and the sheet says "re-save to refresh".
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test --test-concurrency=1 tests/store/homebrew-path-copy-snapshot-1105.test.mts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const PERFECT_SLAYER = 'ID_FMP_EPIC_DESTINY_471';
const FEATURES = ['ID_FMP_CLASS_FEATURE_1939', 'ID_FMP_CLASS_FEATURE_1940', 'ID_FMP_CLASS_FEATURE_1941', 'ID_FMP_CLASS_FEATURE_1942'];
const KILLERS_JUDGMENT = 'ID_FMP_POWER_9499';
const PACK = 'packSampleOld';
const ROOT = `homebrew:${PACK}:oldcopy`;

const OLD_COPY = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null,
  id: 'oldcopy', packId: PACK, category: 'epicDestiny', name: 'Old Slayer Copy',
  fields: { 'Class Features': FEATURES.join(', '), Powers: KILLERS_JUDGMENT },
};

/** The bundle a save made before 0.8.349 embeds: the copy converted as it stands — unleveled id grants. */
async function oldSnapshot(): Promise<Any[]> {
  const { homebrewEntryToBundle } = await import('../../packages/client/src/utils/homebrewResolve.js');
  const bundle = homebrewEntryToBundle(OLD_COPY as Any, 'Sample-Realms');
  const root = bundle[0];
  assert.ok(root.rules.some((r: Any) => r.tag === 'grant' && r.attrs?.name === FEATURES[3] && !r.attrs?.Level),
    'the old snapshot grants Perfect Killer with no level');
  return JSON.parse(JSON.stringify(bundle));
}

beforeEach(async () => {
  const { __clearHomebrewCache } = await import('../../packages/client/src/utils/homebrewResolve.js');
  __clearHomebrewCache();
  // The interpreter's own session cache of resolved bundles, too: each test starts as a fresh page does.
  const { evictHomebrewBundles } = await import('../../packages/client/src/api/interpreter.js');
  evictHomebrewBundles();
  // The pack itself is not readable (another player's private pack, or offline): only the save's snapshot answers.
  (globalThis as Any).__H4E_FAKE_HOMEBREW__ = { packs: {} };
});

async function character(level: number) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(FIGHTER);
  store.setLevel(level);
  await store.setEpicDestiny(ROOT);
  store.recompute();
  await new Promise(r => setTimeout(r, 300));
  store.recompute();
  return store;
}

async function refreshNotes(): Promise<Any[]> {
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const scope = effectScope();
  const s: Any = scope.run(() => useSheetData());
  try { return s.homebrewRefreshNotes.value; } finally { scope.stop(); }
}

test('compendium reachable: a seat or builder started from the save re-grants the official destiny at its levels', async () => {
  const { seedHomebrewCache, stalePathCopies, homebrewSnapshotEntries } = await import('../../packages/client/src/utils/homebrewResolve.js');
  seedHomebrewCache(await oldSnapshot());

  // The delve seat's loader (heroSetup → loadEntryBundles → resolveHomebrewBundle).
  const { loadEntryBundles } = await import('../../packages/client/src/api/interpreter.js');
  const seat = await loadEntryBundles([ROOT]);
  const root: Any = seat.find((e: Any) => e.internalId === ROOT);
  const grants = (root.rules as Any[]).filter(r => r.tag === 'grant');
  assert.ok(!grants.some(r => r.attrs?.name === FEATURES[3] && !r.attrs?.Level), 'the unleveled Perfect Killer grant is gone');
  assert.ok(grants.some(r => r.attrs?.name === FEATURES[3] && r.attrs?.Level === '30'), 'Perfect Killer at 30th level, as the official destiny grants it');
  assert.ok(grants.some(r => r.attrs?.name === KILLERS_JUDGMENT), 'the official destiny power comes with the copy');
  assert.equal(root.specifics['_Template Source'], PERFECT_SLAYER, 'the next save names its template');
  assert.deepEqual(stalePathCopies.value, {});

  const at21 = await character(21);
  const g21 = at21.grantedIds as Set<string>;
  assert.ok(g21.has(FEATURES[0]) && g21.has(FEATURES[1]));
  assert.ok(!g21.has(FEATURES[2]) && !g21.has(FEATURES[3]), 'the 24th- and 30th-level features wait for their levels');
  assert.ok(!g21.has(KILLERS_JUDGMENT));
  const at30 = await character(30);
  for (const id of [...FEATURES, KILLERS_JUDGMENT]) assert.ok((at30.grantedIds as Set<string>).has(id), `${id} at 30th level`);
  assert.deepEqual(await refreshNotes(), [], 'nothing to refresh');

  const saved = homebrewSnapshotEntries([ROOT], new Set([ROOT])).find((e: Any) => e.internalId === ROOT) as Any;
  assert.equal(saved?.specifics?.['_Template Source'], PERFECT_SLAYER);
});

test('compendium unreachable: the copy keeps its saved grants and the sheet says re-save to refresh', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    // The compendium's entry reads fail (the class bundles the builder already holds are not the point here).
    if (/\/api\/entries\//.test(url)) throw new TypeError('Failed to fetch');
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const { seedHomebrewCache, stalePathCopies } = await import('../../packages/client/src/utils/homebrewResolve.js');
    seedHomebrewCache(await oldSnapshot());
    const store = await character(21);
    assert.equal(stalePathCopies.value[ROOT], 'Old Slayer Copy');
    const g = store.grantedIds as Set<string>;
    assert.ok(g.has(FEATURES[3]), 'the saved (old) grant stands: Perfect Killer at 21st, as before');
    const notes = await refreshNotes();
    assert.equal(notes.length, 1);
    assert.match(notes[0].text, /^Old Slayer Copy is an older copy of an official epic destiny; .*Re-save the character in the builder once you are online to refresh it\.$/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
