/**
 * 0.8.363 (Eo3NlqEuhZNEwEHFtmeh — "Random unrelated options appear below morninglord choices"): the reporter's genasi
 * battlemind 29 with Morninglord showed "Choose ability", "Elemental Manifestation", "Build" and "Psionic Study" on the
 * Paragon step. Morninglord (prod ID_FMP_PARAGON_PATH_89) has no select at all; those are the race's and the class's.
 *
 * Cause: restoreFromPayload handed the path, the destiny, the theme and the background the WHOLE restore batch (race +
 * class + path + destiny + every chosen entry) as their bundle, and the Paragon step's choice panel lists the pending
 * selects whose source is in paragonPathBundle (InlineChoices source-bundle="paragon"). A path picked in the session
 * loads its own chain only, which is why the fault showed after a reload. Now each of the four holds its own chain.
 *
 * Fixtures: prod bundles recorded into tests/data/bundles (Genasi ID_FMP_RACE_33, Battlemind ID_FMP_CLASS_124,
 * Morninglord ID_FMP_PARAGON_PATH_89, the destiny Radiant One ID_FMP_EPIC_DESTINY_157, the Stormsoul pick ID_FMP_RACIAL_TRAIT_552).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/path-bundle-scope-1205.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const GENASI = 'ID_FMP_RACE_33';
const BATTLEMIND = 'ID_FMP_CLASS_124';
const MORNINGLORD = 'ID_FMP_PARAGON_PATH_89';
const RADIANT_ONE = 'ID_FMP_EPIC_DESTINY_157';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test('after a reload the path and the destiny hold their own chain, so their steps list only their own picks', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 29, raceInternalId: GENASI, classInternalId: BATTLEMIND,
    paragonPathInternalId: MORNINGLORD, epicDestinyInternalId: RADIANT_ONE,
    baseAbilities: { Str: 10, Con: 18, Dex: 10, Int: 14, Wis: 12, Cha: 8 },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_33': 'Constitution',
      'Racial Trait:ID_FMP_RACIAL_TRAIT_803': 'ID_FMP_RACIAL_TRAIT_552',
    },
  }, 'morninglord', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 10; i++) await sleep(20);
  store.recompute();

  const pathIds = new Set(store.paragonPathBundle.map((e: { internalId: string }) => e.internalId));
  assert.ok(pathIds.has(MORNINGLORD), 'the path is in its bundle');
  assert.ok(!pathIds.has(GENASI) && !pathIds.has(BATTLEMIND), 'the race and the class are not the path\'s');
  assert.ok(!pathIds.has('ID_FMP_RACIAL_TRAIT_552'), 'nor is a chosen racial trait');
  // What the Paragon step's panel would list: the pending selects sourced in the path's bundle.
  const pathSelects = store.pendingSelections.filter((s: { sourceEntryId: string }) => pathIds.has(s.sourceEntryId));
  assert.deepEqual(pathSelects.map((s: { selectionType: string; sourceEntryId: string }) => `${s.selectionType}:${s.sourceEntryId}`), [],
    'Morninglord asks for nothing');
  // The race's and the class's picks are still pending (they belong to their own steps).
  assert.ok(store.pendingSelections.some((s: { sourceEntryId: string }) => !pathIds.has(s.sourceEntryId)), 'the other steps keep theirs');

  const destinyIds = new Set(store.epicDestinyBundle.map((e: { internalId: string }) => e.internalId));
  assert.ok(destinyIds.has(RADIANT_ONE));
  assert.ok(!destinyIds.has(GENASI) && !destinyIds.has(BATTLEMIND) && !destinyIds.has(MORNINGLORD), 'the destiny holds its own chain');
  // The path still applies (its grants are evaluated from its own chain).
  assert.ok(store.grantedIds.has('ID_FMP_CLASS_FEATURE_826'), 'Unflagging Energy is granted');
  assert.ok(store.paragonPathGrantedIds.has('ID_FMP_CLASS_FEATURE_826'));
});
