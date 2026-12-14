/**
 * The setting as an optional filter (Discord, 2026-11): "if I pick Eberron, will all the FR
 * material drop off the list? If not, can that be an option? (It should be optional…)"; "one can toggle on Darksun and
 * … House Vadalis … and use them all simultaneously". More than one world may be ticked on the Details step; an
 * "only show material for my setting(s)" switch (off by default) leaves out, in every builder list, the books that
 * belong wholly to a world not ticked. Census of the local mirror (2026-11-29): the Eberron Player's Guide (61 feats,
 * 177 powers, 22 paths, 4 destinies, 3 races, 1 class…), the FRPG (64 feats, 251 powers, 25 paths…), the Dark Sun
 * Campaign Setting (93 feats, 303 powers, 23 paths, 5 destinies, 2 races), the Neverwinter Campaign Guide and its
 * Essentials printing, the FR Campaign Guide and Living Forgotten Realms are whole-world books.
 *
 * Run: node --import tsx --test tests/unit/setting-filter-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bookSetting, settingExcludedBooks, fitsSettings, settingOf } from '../../packages/shared/src/rules/campaignSetting.ts';
import { readSavedWorlds, toggleWorld, normalizeWorlds, mergeExcludedSources } from '../../packages/client/src/utils/campaignWorlds.ts';

const SOURCES = [
  "Player's Handbook", 'Dragon Magazine 404', 'Dark Sun Campaign Setting', 'Dark Sun Creature Catalog',
  "Eberron Player's Guide", "Eberron Player's Guide,Player's Handbook 3", "Dragon Magazine 365,Eberron Player's Guide",
  "Forgotten Realms Player's Guide", 'Forgotten Realms Campaign Guide', 'Neverwinter Campaign Guide',
  'Player Essentials: Neverwinter Campaign Guide', 'Living Forgotten Realms ', 'Homebrew: Tom, Dick and Harry',
];
const ALLOWED = ['nentir', 'realms', 'eberron', 'darksun', 'ravenloft', 'planescape'];

test('a book is a world\'s only when the whole book is', () => {
  assert.equal(bookSetting("Eberron Player's Guide"), 'eberron');
  assert.equal(bookSetting('Living Forgotten Realms '), 'realms');
  assert.equal(bookSetting('Player Essentials: Neverwinter Campaign Guide'), 'realms');
  assert.equal(bookSetting('Dark Sun Creature Catalog'), 'darksun');
  assert.equal(bookSetting('Dragon Magazine 404'), 'any');
  assert.equal(bookSetting("Player's Handbook"), 'any');
});

test('Eberron ticked: every other world\'s book is left out, the general and Eberron ones are not', () => {
  const out = settingExcludedBooks(SOURCES, ['eberron']);
  assert.deepEqual(out, [
    'Dark Sun Campaign Setting', 'Dark Sun Creature Catalog', 'Forgotten Realms Campaign Guide',
    "Forgotten Realms Player's Guide", 'Living Forgotten Realms', 'Neverwinter Campaign Guide',
    'Player Essentials: Neverwinter Campaign Guide',
  ]);
  // An FRPG power also printed in PHB3 stays: the server keeps an entry while ANY of its books is allowed.
  assert.ok(!out.includes("Player's Handbook 3"));
});

test('more than one world at once; Nentir Vale alone hides every world book; nothing ticked hides nothing', () => {
  const two = settingExcludedBooks(SOURCES, ['eberron', 'darksun']);
  assert.ok(!two.some(b => /Dark Sun|Eberron/.test(b)));
  assert.ok(two.includes("Forgotten Realms Player's Guide"));
  const nentir = settingExcludedBooks(SOURCES, ['nentir']);
  assert.ok(nentir.includes("Eberron Player's Guide") && nentir.includes('Dark Sun Campaign Setting') && nentir.includes('Living Forgotten Realms'));
  assert.deepEqual(settingExcludedBooks(SOURCES, []), []);
  assert.deepEqual(settingExcludedBooks(SOURCES, null), []);
});

test('themes and backgrounds narrow to every ticked world', () => {
  assert.equal(fitsSettings(settingOf({ campaign: 'Dark Sun' }), ['eberron', 'darksun']), true);
  assert.equal(fitsSettings(settingOf({ campaign: 'Forgotten Realms' }), ['eberron', 'darksun']), false);
  assert.equal(fitsSettings('any', ['eberron']), true);
  assert.equal(fitsSettings('realms', []), true);
});

test('saved worlds: the list, else the older single field; toggling; the merged excludeSources keeps homebrew names whole', () => {
  assert.deepEqual(readSavedWorlds({ campaignWorlds: ['eberron', 'darksun', 'eberron', 'bogus'] }, ALLOWED), ['eberron', 'darksun']);
  assert.deepEqual(readSavedWorlds({ campaignSetting: 'realms' }, ALLOWED), ['realms']);
  assert.deepEqual(readSavedWorlds({ campaignSetting: null }, ALLOWED), []);
  assert.deepEqual(readSavedWorlds(null, ALLOWED), []);
  assert.deepEqual(toggleWorld(['eberron'], 'darksun', ALLOWED), ['eberron', 'darksun']);
  assert.deepEqual(toggleWorld(['eberron', 'darksun'], 'eberron', ALLOWED), ['darksun']);
  assert.deepEqual(normalizeWorlds(['any', 'nentir'], ALLOWED), ['nentir']);
  assert.equal(mergeExcludedSources(undefined, []), undefined);
  assert.equal(mergeExcludedSources('Homebrew: Tom, Dick and Harry', ["Eberron Player's Guide"]), "Homebrew: Tom, Dick and Harry,Eberron Player's Guide");
  assert.equal(mergeExcludedSources("Eberron Player's Guide", ["Eberron Player's Guide"]), "Eberron Player's Guide");
});

test('wiring: the store saves campaignWorlds + settingFilter, every builder list uses useBuilderSourceFilter, the table browser does not', () => {
  const root = new URL('../../packages/client/src/', import.meta.url);
  const read = (p: string) => fs.readFileSync(new URL(p, root), 'utf8');
  const store = read('stores/builder-v3.ts');
  assert.match(store, /campaignWorlds: \[\.\.\.campaignWorlds\.value\],\n\s*settingFilter: settingFilter\.value,/);
  assert.match(store, /settingFilter\.value = false;/);
  for (const f of ['ClassStep', 'DetailsStep', 'EpicStep', 'FeatsStep', 'ParagonStep', 'PowersStep', 'RaceStep']) {
    const s = read(`components/builder/steps/${f}.vue`);
    assert.match(s, /= useBuilderSourceFilter\(\);/, f);
    assert.doesNotMatch(s, /= useSourceFilter\(\);/, f);
  }
  assert.match(read('components/builder/RetrainModal.vue'), /= useBuilderSourceFilter\(\);/);
  assert.match(read('components/builder/InlineChoices.vue'), /= useBuilderSourceFilter\(\);/);
  assert.match(read('composables/useEquipmentFilters.ts'), /subject\.value\.atTable\s*\? plainSources\.excludeSourcesParam\.value/);
  const comp = read('composables/useBuilderSourceFilter.ts');
  assert.match(comp, /store\.settingFilter && store\.campaignWorlds\.length/);
});
