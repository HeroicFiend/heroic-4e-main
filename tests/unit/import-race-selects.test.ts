/**
 * An imported eladrin arrives with its subrace chosen.
 *
 * A .dnd4e file's RulesElementTally names the subrace and the traits it traded, but the importer only ever
 * mapped Race / Class / Path / Destiny / hybrid halves, so "Eladrin Subrace" arrived unanswered. That was
 * survivable while the race granted the eladrin skill package itself; migration 075 stops it doing that, so
 * an unanswered subrace now costs +2 Arcana, +2 History and Eladrin Education until the player finds the
 * Race step.
 *
 * The selects below are the real prod shapes (read off /api/interpreter/entry-bundle, 2026-09-18):
 *   ID_DRU_RACIAL_TRAIT_002   select Racial Trait ×1, Category "Eladrin Subrace" (four options)
 *   ID_FMP_SUBRACE_56 Moon Elf  TWO Racial Trait selects, both pipe lists:
 *       ID_FMP_RACIAL_TRAIT_3960 | ID_DRU_RACIAL_TRAIT_003   (Moon Elf vs Eladrin skill bonuses)
 *       ID_FMP_RACIAL_TRAIT_3961 | ID_FMP_RACIAL_TRAIT_17    (Elf Weapon Proficiency vs Eladrin Education)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planRaceSelectResolutions, raceSelectKey, assumedSubraceWarning,
  type RaceSelect, type RaceSelectOption,
} from '../../packages/client/src/utils/importRaceSelects.js';

// ── A minimal Character Builder file for a Moon Elf eladrin ──────────────────
//
// Trimmed to the tally rows that matter; a real export carries the same rows among a few hundred others.
// parseDnd4eFile needs a DOM, which node has none of, so the test reads the ids the way the parser does
// (every RulesElement's internal-id under the tally) and drives the planner with them.
const MOON_ELF_FILE = `<?xml version="1.0" encoding="utf-8"?>
<D20Character>
  <CharacterSheet>
    <Details><name>Faelar</name><Level>1</Level></Details>
    <RulesElementTally>
      <RulesElement name="Eladrin" type="Race" internal-id="ID_FMP_RACE_3" charelem="a1"/>
      <RulesElement name="Wizard" type="Class" internal-id="ID_FMP_CLASS_11" charelem="a2"/>
      <RulesElement name="Moon Elf (Eladrin)" type="Racial Trait" internal-id="ID_FMP_SUBRACE_56" charelem="a3"/>
      <RulesElement name="Moon Elf Skill Bonuses" type="Racial Trait" internal-id="ID_FMP_RACIAL_TRAIT_3960" charelem="a4"/>
      <RulesElement name="Elf Weapon Proficiency" type="Racial Trait" internal-id="ID_FMP_RACIAL_TRAIT_3961" charelem="a5"/>
      <RulesElement name="Fey Step" type="Racial Trait" internal-id="ID_FMP_RACIAL_TRAIT_352" charelem="a6"/>
    </RulesElementTally>
  </CharacterSheet>
</D20Character>`;

/** What parseDnd4eFile's `elements` list reduces to: the tally's internal-ids. */
function talliedIds(xml: string): Set<string> {
  const tally = xml.slice(xml.indexOf('<RulesElementTally>'), xml.indexOf('</RulesElementTally>'));
  return new Set([...tally.matchAll(/internal-id="([^"]+)"/g)].map(m => m[1]));
}

const SUBRACE_SELECT: RaceSelect = {
  selectionType: 'Racial Trait', sourceEntryId: 'ID_DRU_RACIAL_TRAIT_002', category: 'Eladrin Subrace', count: 1,
};
const SUBRACE_OPTIONS: RaceSelectOption[] = [
  { internalId: 'ID_TIV_SUBRACE_DRAGON_405_1', name: 'Llewyrr Elf (Eladrin)' },
  { internalId: 'ID_FMP_SUBRACE_56', name: 'Moon Elf (Eladrin)' },
  { internalId: 'ID_DRU_SUBRACE_02', name: 'Standard Eladrin Racial Traits' },
  { internalId: 'ID_FMP_SUBRACE_57', name: 'Sun Elf (Eladrin)' },
];
const MOON_TRADES: RaceSelect[] = [
  { selectionType: 'Racial Trait', sourceEntryId: 'ID_FMP_SUBRACE_56', category: 'ID_FMP_RACIAL_TRAIT_3960|ID_DRU_RACIAL_TRAIT_003', count: 1 },
  { selectionType: 'Racial Trait', sourceEntryId: 'ID_FMP_SUBRACE_56', category: 'ID_FMP_RACIAL_TRAIT_3961|ID_FMP_RACIAL_TRAIT_17', count: 1 },
];

const loaded = (cat: string) => (cat === 'Eladrin Subrace' ? SUBRACE_OPTIONS : []);

test('the fixture really names the subrace and both trades', () => {
  const ids = talliedIds(MOON_ELF_FILE);
  assert.ok(ids.has('ID_FMP_SUBRACE_56'));
  assert.ok(ids.has('ID_FMP_RACIAL_TRAIT_3960'));
  assert.ok(ids.has('ID_FMP_RACIAL_TRAIT_3961'));
});

test('round 1: the subrace select is answered from the tally', () => {
  const ids = talliedIds(MOON_ELF_FILE);
  const plan = planRaceSelectResolutions([SUBRACE_SELECT], {}, ids, loaded);
  assert.equal(plan.needOptions.length, 0);
  assert.deepEqual(plan.resolutions, [{
    key: 'Racial Trait:ID_DRU_RACIAL_TRAIT_002',
    chosenId: 'ID_FMP_SUBRACE_56',
    optionName: 'Moon Elf (Eladrin)',
    source: 'tally',
  }]);
});

test('round 2: the trades the subrace raised are answered too, each under its own key', () => {
  const ids = talliedIds(MOON_ELF_FILE);
  const resolved = { 'Racial Trait:ID_DRU_RACIAL_TRAIT_002': 'ID_FMP_SUBRACE_56' };
  const plan = planRaceSelectResolutions([SUBRACE_SELECT, ...MOON_TRADES], resolved, ids, loaded);
  assert.equal(plan.resolutions.length, 2);
  assert.deepEqual(plan.resolutions.map(r => [r.key, r.chosenId, r.source]), [
    ['Racial Trait:ID_FMP_SUBRACE_56:ID_FMP_RACIAL_TRAIT_3960|ID_DRU_RACIAL_TRAIT_003', 'ID_FMP_RACIAL_TRAIT_3960', 'tally'],
    ['Racial Trait:ID_FMP_SUBRACE_56:ID_FMP_RACIAL_TRAIT_3961|ID_FMP_RACIAL_TRAIT_17', 'ID_FMP_RACIAL_TRAIT_3961', 'tally'],
  ]);
});

test('two selects on one entry key by category; one select keys bare', () => {
  assert.equal(raceSelectKey(SUBRACE_SELECT, 1), 'Racial Trait:ID_DRU_RACIAL_TRAIT_002');
  assert.equal(raceSelectKey(MOON_TRADES[0], 2),
    'Racial Trait:ID_FMP_SUBRACE_56:ID_FMP_RACIAL_TRAIT_3960|ID_DRU_RACIAL_TRAIT_003');
  // A multi-slot select is left for the player rather than given a guessed slot order.
  assert.equal(raceSelectKey({ ...SUBRACE_SELECT, count: 2 }, 1), null);
});

test('options that have not been fetched are asked for, not guessed at', () => {
  const plan = planRaceSelectResolutions([SUBRACE_SELECT], {}, new Set(['ID_FMP_SUBRACE_56']), () => undefined);
  assert.equal(plan.resolutions.length, 0);
  assert.deepEqual(plan.needOptions, [{ category: 'Eladrin Subrace', sourceEntryId: 'ID_DRU_RACIAL_TRAIT_002' }]);
});

test('a pre-subrace file falls back to Standard, and says so', () => {
  // A CB-era export that names the race and nothing below it.
  const ids = new Set(['ID_FMP_RACE_3', 'ID_FMP_CLASS_11']);
  const plan = planRaceSelectResolutions([SUBRACE_SELECT], {}, ids, loaded);
  assert.deepEqual(plan.resolutions, [{
    key: 'Racial Trait:ID_DRU_RACIAL_TRAIT_002',
    chosenId: 'ID_DRU_SUBRACE_02',
    optionName: 'Standard Eladrin Racial Traits',
    source: 'default',
  }]);
  const warning = assumedSubraceWarning(['Standard Eladrin Racial Traits']);
  assert.match(warning ?? '', /Standard Eladrin Racial Traits/);
  assert.match(warning ?? '', /Race step/);
  assert.equal(assumedSubraceWarning([]), null);
});

test('a trade between two printed traits is never assumed for the player', () => {
  // Nothing in the tally answers either trade, and neither option is a "Standard …" row.
  const plan = planRaceSelectResolutions(MOON_TRADES, {}, new Set(['ID_FMP_RACE_3']), loaded);
  assert.equal(plan.resolutions.length, 0);
  assert.equal(plan.needOptions.length, 0, 'pipe lists carry their own options — no lookup needed');
});

test('selects that are already answered, or not racial, are left alone', () => {
  const ids = talliedIds(MOON_ELF_FILE);
  const resolved = { 'Racial Trait:ID_DRU_RACIAL_TRAIT_002': 'ID_DRU_SUBRACE_02' };
  const plan = planRaceSelectResolutions([
    SUBRACE_SELECT,
    { selectionType: 'Power', sourceEntryId: 'ID_FMP_SUBRACE_56', category: 'ID_FMP_RACIAL_TRAIT_3960|ID_X', count: 1 },
  ], resolved, ids, loaded);
  assert.deepEqual(plan.resolutions, []);
});

test('one tallied element answers one select, not two', () => {
  // Two selects offering the same id: the first takes it, the second waits for the player.
  const twins: RaceSelect[] = [
    { selectionType: 'Racial Trait', sourceEntryId: 'ID_TEST_A', category: 'ID_SHARED|ID_OTHER_1', count: 1 },
    { selectionType: 'Racial Trait', sourceEntryId: 'ID_TEST_B', category: 'ID_SHARED|ID_OTHER_2', count: 1 },
  ];
  const plan = planRaceSelectResolutions(twins, {}, new Set(['ID_SHARED']), loaded);
  assert.equal(plan.resolutions.length, 1);
  assert.equal(plan.resolutions[0].key, 'Racial Trait:ID_TEST_A');
});
