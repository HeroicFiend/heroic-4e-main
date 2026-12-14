/**
 * Hybrid Talent + a homebrew overlay, through the REAL builder store
 * (Reddit). The feat's pick is computed from the hybrid classes,
 * so an overlay's appended `grant` used to be handed over the moment the
 * feat was taken. Now the pick absorbs it: nothing lands until it is chosen.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_9';
const HYBRID_TALENT = 'ID_FMP_FEAT_1366';
const HEALERS_LORE = 'ID_FMP_CLASS_FEATURE_395';
const PICK_KEY = `Class Feature:${HYBRID_TALENT}`;

const tick = () => new Promise(r => setTimeout(r, 50));

function overlayEntry(rules: unknown[]) {
  return {
    id: 'ov1', packId: 'packTest', name: 'Modifies Hybrid Talent', category: 'overlay',
    sourceInternalId: HYBRID_TALENT,
    fields: { '_Overlay Target': HYBRID_TALENT, '_Overlay Kind': 'append' },
    rules,
    level: null, tier: null, keywords: [], actionType: null, powerUsage: null,
    powerType: null, attackType: null, className: null, displayText: null,
    magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null, printPrereqs: null, flavor: null,
    description: '', rulesText: null, createdAt: null, updatedAt: null,
  } as any;
}

async function storeWithOverlay(rules: unknown[] | null) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  // Overlays only apply while homebrew is on in Sources — same gate the app uses.
  usePreferencesStore().showHomebrew = true;
  const { registerOverlayEntries, __clearBundleCache } =
    await import('../../packages/client/src/utils/homebrewResolve.js') as any;
  registerOverlayEntries('packTest', rules ? [overlayEntry(rules)] : []);
  void __clearBundleCache;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(WIZARD);
  await store.setSelectedFeats([{ id: HYBRID_TALENT, internalId: HYBRID_TALENT, name: 'Hybrid Talent' }]);
  store.recompute();
  await tick();
  store.recompute();
  return store;
}

const appliedIds = (store: any) => new Set(store.context.appliedEntries.map((e: any) => e.entryId));

test('an overlay grant on Hybrid Talent waits for the pick instead of landing with the feat', async () => {
  const store = await storeWithOverlay([
    { tag: 'grant', attrs: { name: HEALERS_LORE, type: 'Class Feature' } },
  ]);

  // The feat's own rules still reach the interpreter — the pick is there.
  const pick = store.pendingSelections.find((s: any) => s.sourceEntryId === HYBRID_TALENT);
  assert.ok(pick, 'the Hybrid Talent pick is still offered');
  assert.equal(pick.category, '$$HYBRID');

  // …but the overlay's feature is NOT handed over yet.
  assert.ok(!store.grantedIds.has(HEALERS_LORE), 'overlay feature must not be granted before the pick');
  assert.ok(!appliedIds(store).has(HEALERS_LORE), 'overlay feature must not be evaluated before the pick');

  // Choosing it lands it exactly like a computed option.
  await store.resolveChoice(PICK_KEY, HEALERS_LORE);
  store.recompute();
  assert.ok(appliedIds(store).has(HEALERS_LORE), 'the chosen feature applies its rules');
  assert.equal(store.resolvedChoices[PICK_KEY], HEALERS_LORE);

  // And it survives a save/reload round trip (the pick is stored by key, and
  // the overlay re-registers from the pack on the next load).
  const payload = store.serializePayload();
  assert.equal((payload as any).resolvedChoices[PICK_KEY], HEALERS_LORE);
  await store.restoreFromPayload(payload, 'Overlay Tester');
  await tick();
  store.recompute();
  assert.equal(store.resolvedChoices[PICK_KEY], HEALERS_LORE, 'the pick survives a reload');
  assert.ok(appliedIds(store).has(HEALERS_LORE), 'the chosen feature still applies after a reload');
});

test('the same feat WITHOUT the overlay is unchanged — stock pick, nothing granted', async () => {
  const store = await storeWithOverlay(null);
  const pick = store.pendingSelections.find((s: any) => s.sourceEntryId === HYBRID_TALENT);
  assert.ok(pick, 'the stock pick is offered');
  assert.equal(pick.category, '$$HYBRID');
  assert.ok(!store.grantedIds.has(HEALERS_LORE));
  assert.ok(!appliedIds(store).has(HEALERS_LORE));
  // The feat itself is still granted, and it is the ONLY rule source it was.
  assert.ok(store.grantedIds.has(HYBRID_TALENT));
});
