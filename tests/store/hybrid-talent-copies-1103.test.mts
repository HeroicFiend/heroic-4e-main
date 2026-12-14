/**
 * 0.8.349 (Discord #homebrew-workshop, Oct 31): "How can I concede two automatic hybrid talents to a
 * character? … I've tried to clone the feat, but the clone doesn't give access to a hybrid talent option."
 *
 * A copy of Hybrid Talent made with "Start from an existing feat" now keeps the official feat's rule — the one
 * `select Class Feature Category="$$HYBRID"` (HomebrewEditorPage adoptOfficialFeatChoices) — and names its original
 * in `_Template Source`. Each copy is then a pick of its OWN (keyed by the copy's id), so two copies in two bonus feat
 * slots hand out two different hybrid talents. A copy made before (text only, no rules) still offers nothing.
 *
 * Driven through the REAL builder store; the pack is served by the harness stand-in for Firestore. Hybrid
 * Fighter|Wizard (ID_FMP_HYBRID_CLASS_353 / _360, recorded bundles).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/hybrid-talent-copies-1103.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));
const HYBRID = 'ID_INTERNAL_CLASS_HYBRID';
const HYBRID_TALENT = 'ID_FMP_FEAT_1366';
const COMBAT_SPECIALTY = 'ID_FMP_CLASS_FEATURE_2162';
const FIGHTER_ARMOR = 'ID_FMP_CLASS_FEATURE_1829';

const ENTRY_DEFAULTS = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: 'Hybrid character', flavor: null, description: '', rulesText: null,
};
const BENEFIT = 'Choose a class feature that you gained from one of your hybrid classes. You gain that feature.';
const copy = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  ...ENTRY_DEFAULTS, id, packId: 'packE', name, category: 'feat',
  fields: { Benefit: BENEFIT, '_Template Source': HYBRID_TALENT },
  rules: [{ tag: 'select', attrs: { type: 'Class Feature', number: '1', Category: '$$HYBRID' } }],
  ...over,
});

async function storeWith(entries: unknown[]) {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: { packE: { pack: { name: 'Table Rules', ownerUid: 'u' }, entries } },
  };
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, classInternalId: HYBRID,
    baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 16, Wis: 10, Cha: 8 },
    resolvedChoices: {
      [`Hybrid Class:${HYBRID}:0`]: 'ID_FMP_HYBRID_CLASS_353',
      [`Hybrid Class:${HYBRID}:1`]: 'ID_FMP_HYBRID_CLASS_360',
    },
    selectedPowers: {}, selectedFeats: [], selectedEquipment: [], acquiredRituals: [], trainedSkills: [],
    bonusFeatSlots: 2,
  }, 'reported', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await settle();
  return store;
}

const talentPicks = (store: Any) => store.pendingSelections
  .filter((s: Any) => s.category === '$$HYBRID' && s.selectionType === 'Class Feature')
  .map((s: Any) => `${s.selectionType}:${s.sourceEntryId}`);

test('two copies of Hybrid Talent in two bonus feat slots: two hybrid-talent picks, each landing its own feature', async () => {
  const store = await storeWith([copy('ht1', 'Gift of the Twin Paths'), copy('ht2', 'Second Gift')]);
  const A = 'homebrew:packE:ht1';
  const B = 'homebrew:packE:ht2';
  await store.setSelectedFeats([
    { id: A, internalId: A, name: 'Gift of the Twin Paths' },
    { id: B, internalId: B, name: 'Second Gift' },
  ]);
  store.recompute(); await settle(); store.recompute();

  const keys = talentPicks(store).sort();
  assert.deepEqual(keys, [`Class Feature:${A}`, `Class Feature:${B}`], `one pick per copy (got ${JSON.stringify(keys)})`);

  await store.resolveChoice(`Class Feature:${A}`, COMBAT_SPECIALTY);
  await store.resolveChoice(`Class Feature:${B}`, FIGHTER_ARMOR);
  store.recompute(); await settle(); store.recompute();
  const applied = new Set(store.context.appliedEntries.map((e: Any) => e.entryId));
  assert.ok(applied.has(COMBAT_SPECIALTY), 'the first copy’s talent applies');
  assert.ok(applied.has(FIGHTER_ARMOR), 'the second copy’s talent applies');

  // Survives a save and load.
  const saved = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(saved.resolvedChoices[`Class Feature:${A}`], COMBAT_SPECIALTY);
  assert.equal(saved.resolvedChoices[`Class Feature:${B}`], FIGHTER_ARMOR);
});

test('a copy alongside the official Hybrid Talent: both picks are offered', async () => {
  const store = await storeWith([copy('ht1', 'Gift of the Twin Paths')]);
  const A = 'homebrew:packE:ht1';
  await store.setSelectedFeats([
    { id: HYBRID_TALENT, internalId: HYBRID_TALENT, name: 'Hybrid Talent' },
    { id: A, internalId: A, name: 'Gift of the Twin Paths' },
  ]);
  store.recompute(); await settle(); store.recompute();
  assert.deepEqual(talentPicks(store).sort(), [`Class Feature:${HYBRID_TALENT}`, `Class Feature:${A}`].sort());
});

test('a text-only copy (made before this release) still offers nothing — re-create it from the official feat', async () => {
  const store = await storeWith([copy('old', 'Old Clone', { fields: { Benefit: BENEFIT }, rules: [] })]);
  const A = 'homebrew:packE:old';
  await store.setSelectedFeats([{ id: A, internalId: A, name: 'Old Clone' }]);
  store.recompute(); await settle(); store.recompute();
  assert.deepEqual(talentPicks(store), []);
});

test('the copy’s Benefit text is not read as rules once it carries the official feat’s', async () => {
  const { homebrewEntryToBundle } = await import('../../packages/client/src/utils/homebrewResolve.js');
  const withBonus = copy('hb', 'Copy', { fields: { Benefit: BENEFIT, Bonuses: '+2 Fortitude', '_Template Source': HYBRID_TALENT } });
  const root = homebrewEntryToBundle(withBonus as Any, 'Pack')[0];
  assert.deepEqual(root.rules.map((r: Any) => r.tag), ['select'], 'only the kept rule — the text adds nothing');
  const plain = copy('hp', 'Plain', { fields: { Benefit: BENEFIT, Bonuses: '+2 Fortitude' }, rules: [] });
  const plainRoot = homebrewEntryToBundle(plain as Any, 'Pack')[0];
  assert.ok(plainRoot.rules.length > 0, 'a feat typed by hand still gets its Bonuses read');
});
