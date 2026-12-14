/**
 * "Choose a power you know" picks answer ONE key (0.8.326, reported on Discord with a level-25 ranger): Rattling
 * Exploit ("Choose a martial encounter attack power that you know. That power gains the rattling keyword.")
 * stayed "1 choice remaining — Power — Rattling Exploit → Feats" after the pick was made on the Powers step's
 * "Choices on Powers You Know", and the Feats step had nothing to answer. The Powers step saved
 * "Existing Power:<feat>", the sidebar and the keyword addition read "Power:<feat>", and the Feats step skipped
 * the select because its category ("martial,encounter") looked like the Encounter slots.
 *
 * Real store, the feat's real bundle (the interpreter corpus / recorded fixture).
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const RANGER = 'ID_FMP_CLASS_5';
const RATTLING_EXPLOIT = { id: '4f8a38b3-d21e-4df4-a54f-cdd761168362', internalId: 'ID_FMP_FEAT_897', name: 'Rattling Exploit' };

async function rangerWithFeat() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(RANGER);
  await store.setSelectedFeats([RATTLING_EXPLOIT]);
  store.recompute();
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  return { store, pending: usePendingSelections() };
}

const rattlingPick = (pending: { pendingItems: { value: Array<{ selectionType: string; sourceEntryId: string; existing?: boolean }> } }) =>
  pending.pendingItems.value.find(s => s.selectionType === 'Power' && s.sourceEntryId === RATTLING_EXPLOIT.internalId);

test('unanswered: the pick is pending and the sidebar sends it to the Powers step', async () => {
  const { pending } = await rangerWithFeat();
  const sel = rattlingPick(pending);
  assert.ok(sel, 'Rattling Exploit asks for a power');
  assert.equal(sel!.existing, true);
  assert.equal(pending.stepForPending(sel!).id, 'powers');
});

test('answered on the Powers step: nothing remains, and the power gains Rattling', async () => {
  const { store, pending } = await rangerWithFeat();
  // What "Choices on Powers You Know" writes: the canonical key, the pick's uuid.
  store.selectedPowerMap = { ...store.selectedPowerMap, 'Encounter:0': { id: 'uuid-nonchalant', internalId: 'ID_FMP_POWER_4451', name: 'Nonchalant Collapse' } };
  await store.resolveChoice(`Power:${RATTLING_EXPLOIT.internalId}`, 'uuid-nonchalant');
  store.recompute();
  assert.equal(rattlingPick(pending), undefined, 'no longer "remaining"');
  assert.ok((store.powerKeywordAdditions['uuid-nonchalant'] ?? []).includes('Rattling'), JSON.stringify(store.powerKeywordAdditions));
});

test('a save made the old way ("Existing Power:<feat>") still counts as answered', async () => {
  const { store, pending } = await rangerWithFeat();
  store.resolvedChoices = { ...store.resolvedChoices, [`Existing Power:${RATTLING_EXPLOIT.internalId}`]: 'uuid-nonchalant' };
  store.recompute();
  assert.equal(store.existingPowerChoice(RATTLING_EXPLOIT.internalId), 'uuid-nonchalant');
  assert.equal(rattlingPick(pending), undefined);
});
