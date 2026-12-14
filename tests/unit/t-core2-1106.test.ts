/**
 * 0.8.353 (T-CORE2, plan decision 6): the Sources filter reaches the builder's remaining pick lists — languages, skill
 * trainings, proficiencies, feats, familiars, companions, hybrid-class halves and the $$CLASS Build suggestions — with
 * the 0.8.351 rules (utils/choiceSourceFilter.ts): a pick already made stays (labelled), a required list the filter
 * would empty is listed whole (labelled), an optional one is hidden with its count, an unknown book is kept.
 * Books below are prod's (Nov 6): /api/builder/classes?hybrid=true (24 PHB3 halves, Hybrid Assassin Dragon 385, six
 * Dragon 400), category-options ID_FMP_CLASS_5 ?type=Build / ?type=Companion (the ranger), entry-details for the rest.
 *
 * Run: node --import tsx --test tests/unit/t-core2-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  partitionChoiceOptionsBySources, SOURCE_FILTERED_SELECTION_TYPES,
} from '../../packages/client/src/utils/choiceSourceFilter.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const client = (p: string) => readFileSync(path.join(here, '../../packages/client/src', p), 'utf8');

// "Core books only" switches off every non-core book; these are the ones the cases below meet.
const CORE_OFF = new Set([
  'Dragon Magazine 385', 'Dragon Magazine 400', 'Dragon Magazine 392', 'Martial Power', 'Martial Power 2',
  'Eberron Player\'s Guide', 'Forgotten Realms Player\'s Guide', 'Arcane Power', 'Dragon Magazine 374',
]);
const BOOKS: Record<string, string | null> = {
  // hybrid halves
  ID_FMP_HYBRID_CLASS_FIGHTER: "Player's Handbook 3",
  ID_FMP_HYBRID_CLASS_ROGUE: "Player's Handbook 3",
  ID_FMP_HYBRID_CLASS_ASSASSIN: 'Dragon Magazine 385',
  ID_FMP_HYBRID_CLASS_VAMPIRE: 'Dragon Magazine 400',
  // the ranger's Build suggestions
  ID_FMP_BUILD_18: "Player's Handbook",
  ID_FMP_BUILD_19: "Player's Handbook",
  ID_FMP_BUILD_56: 'Martial Power',
  ID_FMP_BUILD_101: 'Martial Power 2',
  ID_FMP_BUILD_102: 'Martial Power 2',
  // the ranger's Beast Mastery companions
  ID_FMP_COMPANION_1: 'Martial Power',
  ID_FMP_COMPANION_90: 'Dragon Magazine 392',
  ID_FMP_COMPANION_54: "Eberron Player's Guide",
  // languages (the any-language list)
  ID_FMP_LANGUAGE_4: "Player's Handbook",
  ID_FMP_LANGUAGE_19: "Player's Handbook",
  ID_FMP_LANGUAGE_X_FRPG: "Forgotten Realms Player's Guide",
  // a skill (PHB) and an internal skill row with no entries row
  ID_FMP_SKILL_27: "Player's Handbook",
  ID_INTERNAL_SKILL_TRAINING_ATHLETICS: null,
  // familiars: Arcane Power + Dragon 374 only
  ID_FMP_FAMILIAR_1: 'Arcane Power',
  ID_FMP_FAMILIAR_2: 'Dragon Magazine 374',
};
const bookOf = (id: string) => BOOKS[id];
const opts = (...ids: string[]) => ids.map(id => ({ id, name: id }));
const ids = (p: { options: Array<{ id: string }> }) => p.options.map(o => o.id);

test('every list the brief names is filtered; the ability-bonus pick is not', () => {
  for (const t of ['Language', 'Skill Training', 'Proficiency', 'Feat', 'Familiar', 'Companion', 'Hybrid Class', 'Build',
    'Class Feature', 'Trait Package', 'Racial Trait', 'Power', 'CountsAsRace']) {
    assert.ok(SOURCE_FILTERED_SELECTION_TYPES.has(t), t);
  }
  assert.ok(!SOURCE_FILTERED_SELECTION_TYPES.has('Race Ability Bonus'));
});

test('every selection type a builder step hands InlineChoices is filtered (except the ability bonus)', () => {
  const files = ['components/builder/steps/ClassStep.vue', 'components/builder/steps/RaceStep.vue',
    'components/builder/steps/FeatsStep.vue', 'components/builder/steps/PowersStep.vue',
    'components/builder/steps/DetailsStep.vue', 'components/builder/LevelUpModal.vue'];
  const seen = new Set<string>();
  for (const f of files) {
    for (const m of client(f).matchAll(/:selection-types="\[([^\]]*)\]"/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) seen.add(t[1]);
    }
  }
  assert.ok(seen.has('Hybrid Class') && seen.has('Language') && seen.has('Build'), [...seen].join(', '));
  // InlineChoices' own default (Paragon / Epic / theme / background steps).
  for (const m of client('components/builder/InlineChoices.vue').matchAll(/const defaultTypes = \[([^\]]*)\]/g)) {
    for (const t of m[1].matchAll(/'([^']+)'/g)) seen.add(t[1]);
  }
  const missing = [...seen].filter(t => t !== 'Race Ability Bonus' && !SOURCE_FILTERED_SELECTION_TYPES.has(t));
  assert.deepEqual(missing, []);
});

test('hybrid halves under core: the Dragon halves are hidden and counted; a Dragon half already picked stays, labelled', () => {
  const list = opts('ID_FMP_HYBRID_CLASS_ASSASSIN', 'ID_FMP_HYBRID_CLASS_FIGHTER', 'ID_FMP_HYBRID_CLASS_ROGUE', 'ID_FMP_HYBRID_CLASS_VAMPIRE');
  const p = partitionChoiceOptionsBySources(list, bookOf, CORE_OFF, null, false, false);
  assert.deepEqual(ids(p), ['ID_FMP_HYBRID_CLASS_FIGHTER', 'ID_FMP_HYBRID_CLASS_ROGUE']);
  assert.equal(p.hiddenCount, 2);
  const kept = partitionChoiceOptionsBySources(list, bookOf, CORE_OFF, 'ID_FMP_HYBRID_CLASS_VAMPIRE', false, false);
  assert.deepEqual(ids(kept), ['ID_FMP_HYBRID_CLASS_FIGHTER', 'ID_FMP_HYBRID_CLASS_ROGUE', 'ID_FMP_HYBRID_CLASS_VAMPIRE']);
  assert.equal(kept.options[2].outsideSources, 'Dragon Magazine 400');
  assert.equal(kept.hiddenCount, 1);
});

test('the ranger\'s Build suggestions (optional): the two PHB builds, three hidden; all-outside optional stays empty', () => {
  const builds = opts('ID_FMP_BUILD_18', 'ID_FMP_BUILD_56', 'ID_FMP_BUILD_101', 'ID_FMP_BUILD_102', 'ID_FMP_BUILD_19');
  const p = partitionChoiceOptionsBySources(builds, bookOf, CORE_OFF, null, false, true);
  assert.deepEqual(ids(p), ['ID_FMP_BUILD_18', 'ID_FMP_BUILD_19']);
  assert.equal(p.hiddenCount, 3);
  const none = partitionChoiceOptionsBySources(opts('ID_FMP_BUILD_56', 'ID_FMP_BUILD_101'), bookOf, CORE_OFF, null, false, true);
  assert.deepEqual(ids(none), []);
  assert.equal(none.hiddenCount, 2, 'the row still shows "2 more options … Show them"');
});

test('a required companion or familiar list the filter would empty is listed whole, labelled', () => {
  const comp = partitionChoiceOptionsBySources(opts('ID_FMP_COMPANION_1', 'ID_FMP_COMPANION_90', 'ID_FMP_COMPANION_54'), bookOf, CORE_OFF);
  assert.equal(comp.allOutside, true);
  assert.equal(comp.options.length, 3);
  assert.deepEqual(comp.options.map(o => o.outsideSources), ['Martial Power', 'Dragon Magazine 392', "Eberron Player's Guide"]);
  const fam = partitionChoiceOptionsBySources(opts('ID_FMP_FAMILIAR_1', 'ID_FMP_FAMILIAR_2'), bookOf, CORE_OFF);
  assert.equal(fam.allOutside, true);
  assert.equal(fam.hiddenCount, 0);
});

test('languages: the setting language is hidden and counted; "Show them" lists it, labelled', () => {
  const langs = opts('ID_FMP_LANGUAGE_4', 'ID_FMP_LANGUAGE_19', 'ID_FMP_LANGUAGE_X_FRPG');
  const p = partitionChoiceOptionsBySources(langs, bookOf, CORE_OFF);
  assert.deepEqual(ids(p), ['ID_FMP_LANGUAGE_4', 'ID_FMP_LANGUAGE_19']);
  assert.equal(p.hiddenCount, 1);
  const all = partitionChoiceOptionsBySources(langs, bookOf, CORE_OFF, null, true);
  assert.equal(all.options.length, 3);
  assert.equal(all.options[2].outsideSources, "Forgotten Realms Player's Guide");
});

test('skills and proficiencies: book-less rows (internal skill rows, "Simple|Military") are never hidden', () => {
  const p = partitionChoiceOptionsBySources(opts('ID_FMP_SKILL_27', 'ID_INTERNAL_SKILL_TRAINING_ATHLETICS'), bookOf, CORE_OFF);
  assert.deepEqual(ids(p), ['ID_FMP_SKILL_27', 'ID_INTERNAL_SKILL_TRAINING_ATHLETICS']);
  const prof = partitionChoiceOptionsBySources(opts('Simple', 'Military'), () => undefined, CORE_OFF);
  assert.deepEqual(ids(prof), ['Simple', 'Military']);
  assert.equal(prof.hiddenCount, 0);
});

test('InlineChoices: the default watch reads the unfiltered list; the hybrid halves\' books are remembered', () => {
  const src = client('components/builder/InlineChoices.vue');
  const apply = src.slice(src.indexOf('function applySourceFilter('), src.indexOf('function outsideSourcesShown('));
  assert.match(apply, /g\.allOptions = g\.options;\s*\n\s*g\.options = part\.options;/);
  // A select's default (a language the rules name) is applied even when the Sources filter hides it from the list.
  assert.match(src, /const defaultOpt = \(group\.allOptions \?\? group\.options\)\.find\(o =>\s*o\.name === sel\.defaultChoice \|\| o\.id === sel\.defaultChoice/);
  const hyb = src.slice(src.indexOf('async function fetchHybridClasses('), src.indexOf('async function fetchHybridTalentOptions('));
  assert.match(hyb, /rememberChoiceOptionSources\(hybridClasses/);
  // Build suggestions go through fetchOptions with the 'Build' type, whose books are awaited before the list renders.
  assert.match(src, /fetchOptions\(cacheKey, classId, 'Build'\)/);
  assert.match(src, /if \(filterType && SOURCE_FILTERED_SELECTION_TYPES\.has\(filterType\) && excludedSourceSet\.value\.size > 0\)/);
});
