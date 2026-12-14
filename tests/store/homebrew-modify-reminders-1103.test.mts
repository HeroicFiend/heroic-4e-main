/**
 * 0.8.349 (owed since 0.8.347): a homebrew `modify` rule the builder does not apply prints on the sheet as a line to
 * apply by hand, named by the entry that carries it; the shapes the builder DOES apply (an "Added Text" line on a
 * power's card, an unarmed die) stay off that list; an official entry's modifies are never listed.
 *
 * Through the REAL builder store with a homebrew feat served by the harness stand-in for Firestore.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/homebrew-modify-reminders-1103.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { isAppliedModify, homebrewModifyReminders } from '../../packages/client/src/utils/homebrewModifyReminders.js';

type Any = any;
const PACK = 'packMods';
const ENTRY_DEFAULTS = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null,
};

const FEAT = {
  ...ENTRY_DEFAULTS, id: 'arcaneFocus', packId: PACK, category: 'feat', name: 'Arcane Focus', tier: 'heroic',
  fields: { Benefit: 'Your magic missile hits harder.' },
  rules: [
    { tag: 'modify', attrs: { name: 'Magic Missile', type: 'Power', Field: 'Damage', value: '2d4' } },
    { tag: 'modify', attrs: { name: 'Magic Missile', type: 'Power', Field: 'Added Text', value: 'Push 1 on a hit.' } },
    { tag: 'modify', attrs: { name: 'Unarmed attack', Field: 'Damage', value: '1d6' } },
    { tag: 'modify', attrs: { name: 'this', Field: 'Speed', value: '8' } },
  ],
};

test('the classifier: what the builder applies vs what it leaves to the player', () => {
  const m = (o: Record<string, string>) => ({ sourceEntryId: 'x', ...o });
  assert.equal(isAppliedModify(m({ targetName: 'Magic Missile', field: 'Added Text', value: 'Push 1.' })), true);
  assert.equal(isAppliedModify(m({ targetName: 'Unarmed attack', field: 'Damage', value: '1d6' })), true);
  assert.equal(isAppliedModify(m({ targetName: 'Lance of Faith', field: 'Keywords', listAddition: 'Fire' })), true);
  assert.equal(isAppliedModify(m({ targetName: 'Dragon Breath', field: 'Attack Type', value: 'Close blast 3 or 5' })), true);
  assert.equal(isAppliedModify(m({ targetName: 'Twin Strike', targetType: 'Power', field: 'Hit', value: 'The target is also slowed until the end of your next turn.' })), true, 'printed under the card');
  assert.equal(isAppliedModify(m({ targetName: 'Magic Missile', targetType: 'Power', field: 'Damage', value: '2d4' })), false);
  assert.equal(isAppliedModify(m({ targetName: 'this', field: 'Speed', value: '8' })), false);
  const lines = homebrewModifyReminders([
    m({ targetName: 'ID_FMP_POWER_1', field: 'Range', value: '20' }),
    { ...m({ targetName: 'Magic Missile', field: 'Damage', value: '2d4' }), sourceEntryId: 'ID_OFFICIAL' },
  ], id => id === 'x', id => ({ x: 'My Feat', ID_FMP_POWER_1: 'Magic Missile' } as Record<string, string>)[id] ?? null);
  assert.deepEqual(lines, [{ text: 'Magic Missile: Range → 20', source: 'My Feat' }], 'official sources are not listed');
});

test('a homebrew feat’s unapplied modify rules reach the sheet as reminder lines', async () => {
  (globalThis as Any).__H4E_FAKE_HOMEBREW__ = {
    packs: { [PACK]: { pack: { name: 'Mods', ownerUid: 'u' }, entries: [FEAT] } },
  };
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_9');
  const id = `homebrew:${PACK}:arcaneFocus`;
  await store.setSelectedFeats([{ id, internalId: id, name: 'Arcane Focus' }]);
  store.recompute();
  for (let i = 0; i < 40 && !(store.homebrewModifyNotes ?? []).length; i++) await new Promise(r => setTimeout(r, 50));
  const notes = (store.homebrewModifyNotes as Any[]).map(n => `${n.source}: ${n.text}`);
  assert.deepEqual(notes.sort(), ['Arcane Focus: Magic Missile: Damage → 2d4', 'Arcane Focus: Speed → 8'].sort());
  assert.equal(store.cachedStatsSnapshot().unarmedDie, '1d6', 'the unarmed die rule applies, so it is not a reminder');
});
