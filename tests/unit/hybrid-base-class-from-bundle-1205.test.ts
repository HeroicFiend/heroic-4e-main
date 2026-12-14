/**
 * 0.8.363 verify lane (95lkHNlq; NXh6logE). Found by seating the heroes through the table's own path
 * (loadHeroSources + fetchPowerDetails + buildHeroSetup in the page, on the local compendium:
 * scripts/qa-tmp/r363/v2-item12-seat.mjs, then v2-item12-engine.test.ts plays them in the engine):
 *  - Stamp, a hybrid druid|fighter: the entry-bundles API sends a Hybrid Class half's `_ParentClass` and Role only, never
 *    `_BaseClass` (server services/interpreter.ts mapRow), so the seat's hybrid maps stayed empty, his cards kept
 *    "id_fmp_class_3" / "id_fmp_class_126", and Combat Challenge (Hybrid), scoped to "fighter", marked after no power at
 *    all. The half's base class now comes from `_BaseClass`, else `_ParentClass`, else the one class the name map gives
 *    the half's name. Checked against the corpus: all 31 Hybrid Class halves give their own `_BaseClass` this way.
 *  - Moose (Fluid Form): a save from before 0.8.326 holds the Powers step's pick as "Existing Power:<source>", which the
 *    builder still reads; the seat now reads it too.
 *
 * Run: node --import tsx --test tests/unit/hybrid-base-class-from-bundle-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hybridBaseClassesFrom } from '../../packages/client/src/proving/heroSetup.ts';
import { selectKeywordGrants } from '../../packages/client/src/proving/selectKeywordGrants.ts';

// As the entry-bundles API sends them (specifics: _ParentClass and Role only).
const bundle = [
  { internalId: 'ID_FMP_HYBRID_CLASS_353', name: 'Hybrid Fighter', elementType: 'Hybrid Class', specifics: { Role: 'Defender.' } },
  { internalId: 'ID_FMP_HYBRID_CLASS_442', name: 'Hybrid Druid', elementType: 'Hybrid Class', specifics: { Role: 'Controller.' } },
  { internalId: 'ID_FMP_HYBRID_CLASS_894', name: 'Hybrid Sentinel', elementType: 'Hybrid Class', specifics: { _ParentClass: 'ID_FMP_CLASS_126', Role: 'Controller.' } },
  { internalId: 'ID_FMP_CLASS_FEATURE_1528', name: 'Combat Challenge (Hybrid)', elementType: 'Class Feature', specifics: null },
];
// The name map's class rows (name-map.<hash>.json), with the Essentials "Sentinel" class that shares no name with the half's base.
const names = { ID_FMP_CLASS_3: 'Fighter', ID_FMP_CLASS_126: 'Druid', ID_FMP_CLASS_779: 'Sentinel', ID_FMP_HYBRID_CLASS_353: 'Hybrid Fighter' };

test('the halves the API sends without _BaseClass get their base class and its name', () => {
  const r = hybridBaseClassesFrom(bundle, names);
  assert.deepEqual(r.ids, { ID_FMP_HYBRID_CLASS_353: 'ID_FMP_CLASS_3', ID_FMP_HYBRID_CLASS_442: 'ID_FMP_CLASS_126', ID_FMP_HYBRID_CLASS_894: 'ID_FMP_CLASS_126' });
  assert.deepEqual(r.names, { ID_FMP_CLASS_3: 'Fighter', ID_FMP_CLASS_126: 'Druid' });
});

test('_BaseClass wins when it is sent; a name the map gives twice is not guessed', () => {
  const r = hybridBaseClassesFrom([{ internalId: 'H1', name: 'Hybrid Fighter', elementType: 'Hybrid Class', specifics: { _BaseClass: 'ID_FMP_CLASS_3' } }], null);
  assert.deepEqual(r, { ids: { H1: 'ID_FMP_CLASS_3' }, names: { ID_FMP_CLASS_3: 'Fighter' } });
  const twice = hybridBaseClassesFrom([{ internalId: 'H2', name: 'Hybrid Rogue', elementType: 'Hybrid Class', specifics: {} }], { ID_FMP_CLASS_8: 'Rogue', ID_FMP_CLASS_900: 'Rogue' });
  assert.deepEqual(twice.ids, {});
});

test('the seat reads it on the table path (loadHeroSources hands the bundle and the name map to it)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('packages/client/src/proving/heroSetup.ts', 'utf8');
  const body = src.slice(src.indexOf('export async function loadHeroSources'));
  assert.match(body, /const halves = hybridBaseClassesFrom\(bundle, names\);/);
  assert.match(body, /names = await loadNameMap\(\);/);
});

const FLUID_FORM = 'Your ability to switch between chaotic forms allows you a unique balance between beast form and humanoid form. Choose a 1st-level at-will attack power that you know. That power gains the beast form keyword while you are in beast form.';
test('Fluid Form\'s pick saved as "Existing Power:<source>" (before 0.8.326) reaches the card, as "Power:<source>" does', () => {
  const f = [{ id: 'ID_FMP_CLASS_FEATURE_3507', name: 'Fluid Form', text: FLUID_FORM }];
  for (const key of ['Power:ID_FMP_CLASS_FEATURE_3507', 'Existing Power:ID_FMP_CLASS_FEATURE_3507']) {
    const g = selectKeywordGrants(f, [], { [key]: 'ID_FMP_POWER_14498' });
    assert.deepEqual(g.get('ID_FMP_POWER_14498'), { keywords: ['Beast Form (in beast form)'], source: 'Fluid Form' }, key);
  }
});
