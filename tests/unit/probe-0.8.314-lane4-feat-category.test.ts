/**
 * Lane-4 adversarial probe for the Feats step's racial/class/multiclass/
 * general categoriser (packages/client/src/utils/featCategory.ts).
 *
 * Goal: try to break the claims in the 0.8.314 lane-4 test brief — word
 * boundaries (Half-Orc vs Halfling), lowercase input, empty prereqs, a
 * multiclass feat, and the origin-phrase case the brief specifically calls
 * out ("any race with the Fey origin").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRaceNameSet, categorizeFeat } from '../../packages/client/src/utils/featCategory.js';

const COMPENDIUM_RACES = [
  'Human', 'Dwarf', 'Elf', 'Eladrin', 'Half-Elf', 'Half-Orc', 'Halfling', 'Drow',
  'Shadar-kai', 'Revenant', 'Changeling', 'Genasi',
];

test('word boundary: Half-Orc and Halfling never cross-match each other', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.equal(categorizeFeat({ printPrereqs: 'Halfling' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Half-Orc' }, set), 'racial');
  // A prereq that is ONLY "Half" (nobody prints this, but the word-boundary
  // regex must not treat "Half-Orc"/"Halfling" as containing a bare "half"
  // token that could false-match something else naming "half").
  assert.equal(categorizeFeat({ printPrereqs: 'Half a level' }, set), 'general',
    'a stray "half" substring must not read as either race');
});

test('simple race names, lowercase input, and the multi-race OR line', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.equal(categorizeFeat({ printPrereqs: 'Elf or Eladrin' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Drow' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Shadar-kai' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Revenant' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Changeling' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Human' }, set), 'racial');
  // Case: the categoriser lowercases internally, so a prereq the data
  // happens to print in any case still resolves.
  assert.equal(categorizeFeat({ printPrereqs: 'human' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'DWARF; Str 13' }, set), 'racial');
});

test('a targeting restriction that merely NAMES a creature type is not a race prereq', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  // "humanoid ally" must not read as the Human race (word-boundary already
  // covered by the committed test's "Humanoid form"); this is the phrase
  // from the brief specifically.
  assert.equal(categorizeFeat({ printPrereqs: 'humanoid ally' }, set), 'general');
});

test('empty prereqs and a multiclass feat', () => {
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.equal(categorizeFeat({ printPrereqs: '' }, set), 'general');
  assert.equal(categorizeFeat({ printPrereqs: null }, set), 'general');
  assert.equal(categorizeFeat({ printPrereqs: undefined }, set), 'general');
  // multiclassTarget wins even over a prereq string that would otherwise
  // read as racial or class.
  assert.equal(
    categorizeFeat({ printPrereqs: 'Dwarf, Str 13', multiclassTarget: 'Fighter' }, set),
    'multiclass');
});

test('RESOLVED: an origin-worded racial prereq files under Racial', () => {
  // Fey Cantrip and similar feats print an origin-based alternative
  // ("Fey origin or Fey Bond feat") rather than a race name. The server's
  // checkFeatEligibility has always understood bare "<origin> origin"
  // clauses; this client-side bucket categoriser did not, so the feat filed
  // under General even though it is race-gated — the same miscategorisation
  // the hobgoblin fix was chasing, worded differently. Fixed in the
  // 0.8.314 fix round: the origin phrase and "any race …" both read racial.
  const set = buildRaceNameSet(COMPENDIUM_RACES);
  assert.equal(categorizeFeat({ printPrereqs: 'Any race with the Fey origin' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Fey origin' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Shadow origin, Cha 13' }, set), 'racial');
  assert.equal(categorizeFeat({ printPrereqs: 'Elemental origin' }, set), 'racial');
  // A class prereq that merely says "origin" of something else is untouched.
  assert.equal(categorizeFeat({ printPrereqs: 'Any divine class' }, set), 'class');
});
