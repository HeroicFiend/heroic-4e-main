/**
 * 0.8.351 (B-RULES3, B-HBW2's leftover): a stale path-copy bundle healed MID-SESSION is picked up without a reload.
 *
 * B-HBW2 heals a pre-0.8.347 destiny copy seeded from a save (homebrewResolve healSeededPathCopy) when the compendium
 * answers; when it does not, the copy keeps its saved grants and `stalePathCopies` names it. But the interpreter's
 * session cache (api/interpreter bundleCache) kept its own array of the stale bundle, and nothing asked again, so the
 * copy stayed stale until the page reloaded. Now:
 *  - a stale copy is retried on a timer (here: run at once through the test seam);
 *  - the heal tells the interpreter to drop its array (onPathCopyHealed), so the seat's loader gets the healed bundle;
 *  - the builder store, watching `stalePathCopies`, re-reads its destiny bundle and recomputes.
 *
 * Same fixture as homebrew-path-copy-snapshot-1105 (Perfect Slayer copy, the pack not readable — only the save answers).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test --test-concurrency=1 tests/store/b-rules3-path-copy-heal-1105.test.mts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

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

async function oldSnapshot(): Promise<Any[]> {
  const { homebrewEntryToBundle } = await import('../../packages/client/src/utils/homebrewResolve.js');
  return JSON.parse(JSON.stringify(homebrewEntryToBundle(OLD_COPY as Any, 'Sample-Realms')));
}

beforeEach(async () => {
  const { __clearHomebrewCache } = await import('../../packages/client/src/utils/homebrewResolve.js');
  __clearHomebrewCache();
  const { evictHomebrewBundles } = await import('../../packages/client/src/api/interpreter.js');
  evictHomebrewBundles();
  (globalThis as Any).__H4E_FAKE_HOMEBREW__ = { packs: {} };
});

const tick = (ms = 50) => new Promise(r => setTimeout(r, ms));

test('stale at load (compendium unreachable), healed mid-session: the seat loader and the open builder get the healed destiny', async () => {
  const realFetch = globalThis.fetch;
  let offline = true;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    if (offline && /\/api\/entries\//.test(url)) throw new TypeError('Failed to fetch');
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const { seedHomebrewCache, stalePathCopies, __retryStalePathCopiesNow } = await import('../../packages/client/src/utils/homebrewResolve.js');
    const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
    const { loadEntryBundles } = await import('../../packages/client/src/api/interpreter.js');
    seedHomebrewCache(await oldSnapshot());

    setActivePinia(createPinia());
    localStorage.clear();
    usePreferencesStore().showHomebrew = true;
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    await store.setClass(FIGHTER);
    store.setLevel(21);
    await store.setEpicDestiny(ROOT);
    store.recompute();
    await tick(300);
    store.recompute();
    assert.equal(stalePathCopies.value[ROOT], 'Old Slayer Copy', 'stale at load');
    assert.ok((store.grantedIds as Set<string>).has(FEATURES[3]), 'the saved (old) grant: Perfect Killer at 21st');
    const seatBefore = await loadEntryBundles([ROOT]);
    assert.ok((seatBefore.find((e: Any) => e.internalId === ROOT) as Any).rules.some((r: Any) => r.tag === 'grant' && r.attrs?.name === FEATURES[3] && !r.attrs?.Level),
      "the interpreter's session copy is the stale one");

    // The compendium answers again; the stale copy's retry fires (its timer, run now).
    offline = false;
    await __retryStalePathCopiesNow();
    assert.deepEqual(stalePathCopies.value, {}, 'healed — off the stale list');

    // The seat's loader: the interpreter dropped its stale array and resolves the healed bundle.
    const seat = await loadEntryBundles([ROOT]);
    assert.equal(seatBefore.length, 1, 'offline: the stale array holds the copy alone (its official grants could not be read)');
    for (const id of [...FEATURES, KILLERS_JUDGMENT]) assert.ok(seat.some((e: Any) => e.internalId === id), `the healed array carries ${id}`);
    const root: Any = seat.find((e: Any) => e.internalId === ROOT);
    assert.equal(root.specifics['_Template Source'], PERFECT_SLAYER);
    assert.ok(root.rules.some((r: Any) => r.tag === 'grant' && r.attrs?.name === FEATURES[3] && r.attrs?.Level === '30'), 'Perfect Killer at 30th, from the official destiny');
    assert.ok(!root.rules.some((r: Any) => r.tag === 'grant' && r.attrs?.name === FEATURES[3] && !r.attrs?.Level), 'the unleveled grant is gone');

    // The open builder: no reload, no restore — its watcher re-read the destiny and recomputed.
    for (let i = 0; i < 60 && (store.grantedIds as Set<string>).has(FEATURES[3]); i++) await tick();
    const g = store.grantedIds as Set<string>;
    assert.ok(!g.has(FEATURES[3]), 'Perfect Killer waits for 30th level now');
    assert.ok(g.has(FEATURES[0]) && g.has(FEATURES[1]), 'the 21st-level features stand');
  } finally {
    globalThis.fetch = realFetch;
  }
});
