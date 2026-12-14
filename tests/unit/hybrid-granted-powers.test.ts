/**
 * sg9oZb3twOkvEFXxqbmQ: "Could not load granted powers" on every hybrid that carries a
 * class-feature power printed without a Class line (Hunter's Quarry on a Hybrid Ranger).
 *
 * The Powers step reads each hybrid's granted powers from entry-details to know which usage buckets
 * they fill. A row with no Class line was checked against its loaded source; bundle rows carry rules and
 * no `specifics`, so a LOADED source with no specifics was read as "unknown" and the whole read threw —
 * on every retry, for every such hybrid. A loaded source is the proof; only a source that names a Class
 * contradicts the row.
 *
 * CoUM7T0o6oIeuEwXKWn0: the same banner on every tab for a Deva Hybrid Warlord|Shaman with the
 * Ghost of the Past theme, at every level. Its power Guidance of the Past prints
 * `Class: ID_TIV_THEME_DRAGON_MAGAZINE_430-1`, an id no compendium entry carries, so the name map could
 * not name it and the read threw "Unresolved granted power class". Sweeping prod turned up two more
 * data-fixed throws: Exemplar of Avandra's `…_CLASS_FEATURE` rows print no Power Usage, and the Animal
 * Master theme grants `CLASS_FEATURE_ASSIGNMENT_ID_FMP_POWER_14099`, which entry-details cannot serve.
 * A retry can clear none of them, so the read now throws only on a partial response.
 *
 * 0.8.330 (0Ru6bJMHrWT2V6kXvZvi): PHB3 pairs at-will ATTACK, encounter ATTACK, daily ATTACK and utility
 * powers, so an attack bucket now needs an attack power (Power Type "Attack", or a feature card printing an attack
 * roll). Non-attack class-feature powers (Majestic Word, Inspiring Word, Healing Spirit, Call Spirit Companion) fill
 * no bucket — Majestic Word had covered a Hybrid Bard's encounter half. The fixtures below carry the Attack line
 * the live rows print (Spirit's Wrath), since the read uses it now.
 *
 * Run: node --import tsx --test tests/unit/hybrid-granted-powers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantedCategory, grantedCoverageIds, readGrantedPowerMeta } from '../../packages/client/src/components/builder/steps/grantedPowers.ts';

const NAME_MAP = { ID_FMP_CLASS_147: 'Shaman', ID_FMP_RACE_37: 'Goliath' };
// What the live entry-details returned for the reporter's Hybrid Shaman|Ranger (Goliath).
const ENTRIES = [
  { internalId: 'ID_FMP_POWER_3773', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'Encounter (Special)', 'Power Type': 'Feature' } },
  { internalId: 'ID_FMP_POWER_6515', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'At-Will', 'Power Type': 'Feature' } },
  { internalId: 'ID_FMP_POWER_6188', fields: { Class: 'ID_FMP_RACE_37', 'Power Usage': 'Encounter', 'Power Type': 'Utility' } },
  { internalId: 'ID_FMP_POWER_3775', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'Encounter', 'Power Type': 'Feature' } },
  { internalId: 'ID_FMP_POWER_5598', fields: { 'Power Usage': 'At-Will' } }, // Hunter's Quarry: no Class line
];
const IDS = ENTRIES.map(e => e.internalId);
// Bundle rows: rules only, no specifics — exactly what the store holds.
const SOURCES = IDS.map(internalId => ({ internalId }));

test('a classless granted power whose source is loaded (bundle row, no specifics) is skipped, not an error', () => {
  const meta = readGrantedPowerMeta(IDS, ENTRIES, SOURCES, NAME_MAP);
  // The shaman's three feature powers make no attack, so (0.8.330) they fill no attack bucket; the racial utility stays.
  assert.deepEqual(meta, [
    { category: 'Utility', className: 'goliath' },
  ]);
});

// A classless ATTACK row (the class-from-source read is about the Class line, not the bucket).
const CLASSLESS_ATTACK = ENTRIES.map(e => e.internalId === 'ID_FMP_POWER_5598'
  ? { ...e, fields: { ...e.fields, 'Power Type': 'Attack' } } : e);

test('a classless row whose loaded source names a Class reads the class from the source', () => {
  const sources = SOURCES.map(s => s.internalId === 'ID_FMP_POWER_5598' ? { ...s, specifics: { Class: 'ID_FMP_CLASS_147' } } : s);
  const meta = readGrantedPowerMeta(IDS, CLASSLESS_ATTACK, sources, NAME_MAP);
  assert.deepEqual(meta.at(-1), { category: 'At-Will', className: 'shaman' });
});

test('a classless row whose source the store never loaded is classless too (fills neither half)', () => {
  const sources = SOURCES.filter(s => s.internalId !== 'ID_FMP_POWER_5598');
  assert.equal(readGrantedPowerMeta(IDS, CLASSLESS_ATTACK, sources, NAME_MAP).length, 1);
});

// What the live entry-details returned for a user's Deva Hybrid Warlord|Shaman (Ghost of the Past), level 7:
// the seven granted power ids the Powers step asks about, trimmed to the fields the read uses.
const REPORTED_NAME_MAP = { ID_FMP_CLASS_147: 'Shaman', ID_FMP_CLASS_8: 'Warlord', ID_FMP_RACE_35: 'Deva', ID_DRAG430_THEME_1: 'Ghost of the Past' };
const REPORTED_ENTRIES = [
  { internalId: 'ID_FMP_POWER_12865', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'At-Will', 'Power Type': 'Feature', Attack: 'Wisdom vs. AC' } }, // Spirit's Wrath
  { internalId: 'ID_FMP_POWER_1590', fields: { Class: 'ID_FMP_CLASS_8', 'Power Usage': 'Encounter', 'Power Type': 'Feature' } }, // Inspiring Word
  { internalId: 'ID_FMP_POWER_3773', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'Encounter (Special)', 'Power Type': 'Feature' } }, // Healing Spirit
  { internalId: 'ID_FMP_POWER_3775', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'Encounter', 'Power Type': 'Feature' } }, // Speak with Spirits
  { internalId: 'ID_FMP_POWER_6186', fields: { Class: 'ID_FMP_RACE_35', 'Power Usage': 'Encounter', 'Power Type': 'Utility' } }, // Memory of a Thousand Lifetimes
  { internalId: 'ID_FMP_POWER_6515', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'At-Will', 'Power Type': 'Feature' } }, // Call Spirit Companion
  // Guidance of the Past: its Class line names the theme by an id no entry carries (the theme is ID_DRAG430_THEME_1).
  { internalId: 'ID_TIV_POWER_DRAGON_430-1-1-1', fields: { Class: 'ID_TIV_THEME_DRAGON_MAGAZINE_430-1', 'Power Usage': 'Encounter', 'Power Type': 'Attack' } },
];
const REPORTED_IDS = REPORTED_ENTRIES.map(e => e.internalId).sort();

test('a Class id the name map lacks (Guidance of the Past) is skipped, and the rest still reads', () => {
  const meta = readGrantedPowerMeta(REPORTED_IDS, REPORTED_ENTRIES, REPORTED_IDS.map(internalId => ({ internalId })), REPORTED_NAME_MAP);
  // Spirit's Wrath prints an attack roll (an at-will attack for the shaman half); Inspiring Word, Healing Spirit,
  // Speak with Spirits and Call Spirit Companion make no attack and fill no bucket (0.8.330).
  assert.deepEqual(meta, [
    { category: 'At-Will', className: 'shaman' },
    { category: 'Utility', className: 'deva' },
  ]);
});

test('an unresolved Class id is still an error while the name map is not loaded', () => {
  assert.throws(() => readGrantedPowerMeta(REPORTED_IDS, REPORTED_ENTRIES, [], {}), /Unresolved granted power class/);
});

test('a row with no readable Power Usage fills no category (Exemplar of Avandra feature row)', () => {
  const entries = [{ internalId: 'ID_FMP_POWER_14092_CLASS_FEATURE', fields: { Type: 'Encounter', Class: 'ID_FMP_PARAGON_PATH_848', Level: '11', Powers: 'ID_FMP_POWER_14092' } }];
  assert.deepEqual(readGrantedPowerMeta(['ID_FMP_POWER_14092_CLASS_FEATURE'], entries, [], { ID_FMP_PARAGON_PATH_848: 'Exemplar of Avandra' }), []);
});

test('only a partial response is an error: a missing requested id, a row without fields', () => {
  assert.throws(() => readGrantedPowerMeta([...IDS, 'ID_FMP_POWER_1'], ENTRIES, SOURCES, NAME_MAP), /Incomplete granted powers/);
  assert.throws(() => readGrantedPowerMeta(['x'], [{ internalId: 'x' }], [], NAME_MAP), /Missing granted power fields/);
  assert.deepEqual(readGrantedPowerMeta(['x'], [{ internalId: 'x', fields: { Class: 'ID_FMP_CLASS_999', 'Power Usage': 'At-Will' } }], [], NAME_MAP), []);
  assert.deepEqual(readGrantedPowerMeta(['x'], [{ internalId: 'x', fields: { Class: 'ID_FMP_CLASS_147', 'Power Usage': 'Weekly' } }], [], NAME_MAP), []);
});

test('grantedCoverageIds asks only for power ids entry-details can serve', () => {
  assert.deepEqual(grantedCoverageIds(new Set([
    'ID_TIV_POWER_DRAGON_430-1-1-1', 'ID_FMP_POWER_1590', 'CLASS_FEATURE_ASSIGNMENT_ID_FMP_POWER_14099',
    'ID_INTERNAL_POWER_MELEE_BASIC', 'ID_KDM_POWER_1', 'ID_FMP_POWER_SOURCE_1', 'homebrew:pack:ID_X_POWER_1', 'ID_FMP_CLASS_147',
  ])), ['ID_FMP_POWER_1590', 'ID_TIV_POWER_DRAGON_430-1-1-1']);
});

test('grantedCategory reads the usage bucket, with Utility from Power Type', () => {
  assert.equal(grantedCategory({ 'Power Usage': 'Encounter (Special)', 'Power Type': 'Attack' }), 'Encounter');
  assert.equal(grantedCategory({ 'Power Usage': 'Daily', 'Power Type': 'Utility' }), 'Utility');
  assert.equal(grantedCategory({ 'Power Usage': 'At-Will', 'Power Type': 'Attack' }), 'At-Will');
  assert.equal(grantedCategory({}), '');
});

test('0.8.330: an attack bucket needs an attack power — a non-attack feature power fills none', () => {
  // Majestic Word (Hybrid Bard): "Bard Feature", Encounter (Special), a heal — not an encounter ATTACK power.
  assert.equal(grantedCategory({ 'Power Usage': 'Encounter (Special)', 'Power Type': 'Feature', Effect: 'The target can spend a healing surge…' }), '');
  // A feature card that prints an attack roll still counts (Spirit's Wrath).
  assert.equal(grantedCategory({ 'Power Usage': 'At-Will', 'Power Type': 'Feature', Attack: 'Wisdom vs. AC' }), 'At-Will');
  assert.equal(grantedCategory({ 'Power Usage': 'Encounter', 'Primary Attack': 'Strength vs. AC' }), 'Encounter');
  // No Power Type and no attack roll (Hunter's Quarry): none.
  assert.equal(grantedCategory({ 'Power Usage': 'At-Will' }), '');
});
