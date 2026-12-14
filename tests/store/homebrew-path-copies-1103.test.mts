/**
 * 0.8.349 — homebrew paragon paths and epic destinies on the sheet and in the builder.
 *
 *  1. (mbumQVDrRrw3bh70cchN): with a homebrew path or destiny chosen the sheet's header printed
 *     "PARAGON PATH: PARAGON PATH" / "EPIC DESTINY: EPIC DESTINY" — the label read the official name map, which does
 *     not know a homebrew id, and fell back to the category. The reporter's destiny is the shape here: "Sample Slayer", a copy of the
 *     official Perfect Slayer (ID_FMP_EPIC_DESTINY_471) with `_Template Source`.
 *  2. The 0.8.347 owed item: a copy made BEFORE 0.8.347 has no `_Template Source` — only the official feature ids in
 *     its Features box — and granted every feature at 21st level and no official power. It is healed on load: the
 *     official destiny is read off the compendium and its own leveled grants replace the unleveled id grants.
 *
 * Through the REAL builder store and the REAL sheet composable, the pack served by the harness stand-in for Firestore.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-path-copies-1103.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const PERFECT_SLAYER = 'ID_FMP_EPIC_DESTINY_471';
const FEATURES = ['ID_FMP_CLASS_FEATURE_1939', 'ID_FMP_CLASS_FEATURE_1940', 'ID_FMP_CLASS_FEATURE_1941', 'ID_FMP_CLASS_FEATURE_1942'];
const KILLERS_JUDGMENT = 'ID_FMP_POWER_9499';
const PACK = 'packSample';

const ENTRY_DEFAULTS = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null,
};

const ENTRIES = [
  { ...ENTRY_DEFAULTS, id: 'sampleslayer', packId: PACK, category: 'epicDestiny', name: 'Sample Slayer',
    printPrereqs: '21st level, assassin or avenger', fields: { '_Template Source': PERFECT_SLAYER } },
  { ...ENTRY_DEFAULTS, id: 'oldcopy', packId: PACK, category: 'epicDestiny', name: 'Old Slayer Copy',
    fields: { 'Class Features': FEATURES.join(', '), Powers: KILLERS_JUDGMENT } },
  { ...ENTRY_DEFAULTS, id: 'ashpath', packId: PACK, category: 'paragonPath', name: 'Path of Ash',
    fields: { 'Class Features': 'Ash Step (Level 11): You can shift 1 square as a minor action.' } },
];

async function character(level: number, path: string | null, destiny: string | null) {
  (globalThis as Any).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: 'Sample-Realms', ownerUid: 'u' }, entries: ENTRIES } },
  };
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(FIGHTER);
  store.setLevel(level);
  if (path) await store.setParagonPath(`homebrew:${PACK}:${path}`);
  if (destiny) await store.setEpicDestiny(`homebrew:${PACK}:${destiny}`);
  store.recompute();
  await new Promise(r => setTimeout(r, 300));
  store.recompute();
  return store;
}

async function sheet() {
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const scope = effectScope();
  const s: Any = scope.run(() => useSheetData());
  return { s, stop: () => scope.stop() };
}

test('the sheet names a homebrew paragon path and epic destiny — not "Paragon Path: Paragon Path"', async () => {
  const store = await character(21, 'ashpath', 'sampleslayer');
  assert.equal(store.paragonPathName, 'Path of Ash');
  assert.equal(store.epicDestinyName, 'Sample Slayer');
  const { s, stop } = await sheet();
  try {
    assert.equal(s.paragonPath.value?.label, 'Path of Ash');
    assert.equal(s.epicDestiny.value?.label, 'Sample Slayer');
    assert.equal(s.identity.value.paragonPath, 'Path of Ash');
    assert.equal(s.identity.value.epicDestiny, 'Sample Slayer');
  } finally { stop(); }
});

test('a pre-0.8.347 destiny copy (feature ids, no _Template Source) is read as started from Perfect Slayer', async () => {
  const { inferPathTemplateSource } = await import('../../packages/client/src/utils/homebrewResolve.js');
  const inferred = await inferPathTemplateSource(ENTRIES[1] as Any);
  assert.equal(inferred?.templateId, PERFECT_SLAYER);

  const at21 = await character(21, null, 'oldcopy');
  const g21 = at21.grantedIds as Set<string>;
  assert.ok(g21.has(FEATURES[0]) && g21.has(FEATURES[1]), `21st-level features: ${[...g21].filter(i => /FEATURE_19[34]/.test(i)).join(', ')}`);
  assert.ok(!g21.has(FEATURES[2]), 'Blooded but Unbowed waits for 24th level');
  assert.ok(!g21.has(FEATURES[3]), 'Perfect Killer waits for 30th level');
  assert.ok(!g21.has(KILLERS_JUDGMENT), 'Killer’s Judgment waits for 26th level');

  const at30 = await character(30, null, 'oldcopy');
  const g30 = at30.grantedIds as Set<string>;
  for (const id of FEATURES) assert.ok(g30.has(id), `${id} at 30th level`);
  assert.ok(g30.has(KILLERS_JUDGMENT), 'the official destiny power comes with the copy');
});

test('a copy that names its own features (not an id list) is left alone', async () => {
  const { inferPathTemplateSource } = await import('../../packages/client/src/utils/homebrewResolve.js');
  assert.equal(await inferPathTemplateSource(ENTRIES[2] as Any), null);
  assert.equal(await inferPathTemplateSource(ENTRIES[0] as Any), null, 'a copy with _Template Source needs no healing');
});
