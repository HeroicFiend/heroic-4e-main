/**
 * Arcane Admixture's "choose one arcane power you know" (Discord 2026-09-12): a Binder's at-wills
 * are granted, never picked, so a list built from slot picks alone could not offer them.
 *
 * Run: node --import tsx --test tests/unit/existing-power-options.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existingPowerCandidates, filterExistingPowersByKeyword, isKeywordCategory } from '../../packages/client/src/utils/existingPowerOptions.ts';

const NAME_MAP: Record<string, string> = {
  ID_FMP_POWER_13902: 'Echoing Dirge',
  ID_FMP_POWER_13877: 'Shadow Claws',
  ID_FMP_POWER_5597: "Warlock's Curse",
  ID_INTERNAL_POWER_MELEE_BASIC_ATTACK: 'Melee Basic Attack',
  ID_FMP_POWER_SOURCE_2: 'Arcane',
  ID_FMP_CLASS_FEATURE_3684: 'Gloom Pact Boon (Binder)',
};
const GRANTED = ['ID_FMP_POWER_13902', 'ID_FMP_POWER_13877', 'ID_FMP_POWER_5597', 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', 'ID_FMP_POWER_SOURCE_2', 'ID_FMP_CLASS_FEATURE_3684', 'ID_FMP_POWER_9999'];
const SELECTED = [
  { internalId: 'ID_FMP_POWER_13904', name: 'Hound of Dark Omen' },
  { internalId: 'ID_FMP_POWER_13657', name: 'Ethereal Stride' },
  { internalId: null, name: 'broken row' },
];

test('candidates are the picks plus every named granted power, picks first, no sources or features', () => {
  const c = existingPowerCandidates({ selected: SELECTED, grantedIds: GRANTED, nameMap: NAME_MAP });
  assert.deepEqual(c.map(x => x.name), ['Hound of Dark Omen', 'Ethereal Stride', 'Echoing Dirge', 'Shadow Claws', "Warlock's Curse", 'Melee Basic Attack']);
  // A granted id the name map cannot name is left out (it would render as an id), as is a duplicate.
  const dup = existingPowerCandidates({ selected: [{ internalId: 'ID_FMP_POWER_13902', name: 'Echoing Dirge' }], grantedIds: ['ID_FMP_POWER_13902'], nameMap: NAME_MAP });
  assert.equal(dup.length, 1);
});

test('the keyword filter keeps arcane powers, drops the rest, keeps unknown rows and the saved pick', () => {
  const c = existingPowerCandidates({ selected: SELECTED, grantedIds: GRANTED, nameMap: NAME_MAP });
  const kw: Record<string, string[] | undefined> = {
    ID_FMP_POWER_13904: ['Arcane', 'Implement', 'Shadow'],
    ID_FMP_POWER_13657: ['Arcane', 'Teleportation'],
    ID_FMP_POWER_13902: ['Arcane', 'Fear', 'Implement', 'Psychic', 'Shadow'],
    ID_FMP_POWER_13877: ['Arcane', 'Cold', 'Implement', 'Shadow'],
    ID_FMP_POWER_5597: [],
    ID_INTERNAL_POWER_MELEE_BASIC_ATTACK: ['Weapon'],
  };
  const arcane = filterExistingPowersByKeyword(c, 'Arcane', kw);
  assert.deepEqual(arcane.map(x => x.name), ['Hound of Dark Omen', 'Ethereal Stride', 'Echoing Dirge', 'Shadow Claws']);
  // The saved pick survives even when its keywords say otherwise (an older choice must stay visible).
  const kept = filterExistingPowersByKeyword(c, 'Arcane', kw, 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK');
  assert.ok(kept.some(x => x.id === 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK'));
  // A row entry-details did not return is kept (fail open).
  const partial = filterExistingPowersByKeyword(c, 'Arcane', { ID_INTERNAL_POWER_MELEE_BASIC_ATTACK: ['Weapon'] });
  assert.equal(partial.length, c.length - 1);
  assert.equal(filterExistingPowersByKeyword(c, 'arcane ', kw).length, 4);
});

test('a keyword category is one plain word or phrase, never an id, pipe list, macro or class scope', () => {
  assert.equal(isKeywordCategory('Arcane'), true);
  assert.equal(isKeywordCategory('Divine'), true);
  assert.equal(isKeywordCategory('ID_FMP_POWER_1|ID_FMP_POWER_2'), false);
  assert.equal(isKeywordCategory('$$CLASS,at-will,1'), false);
  assert.equal(isKeywordCategory('executioner class'), false);
  assert.equal(isKeywordCategory(''), false);
  assert.equal(isKeywordCategory(null), false);
});

// ── 0.8.354: the whole rule ──────────────────────────────────────────────────────────────────────────────────────
// The Category texts are the live compendium's (surveyed 2026-11-10 with scripts/qa-tmp/r354-existing-select-survey.mjs
// and r354-select-survey.mjs): 12 feat rules, 6 epic destiny rules, 3 paragon path rules.
import { parseExistingPowerCategory, filterExistingPowersByRule, ruleNarrows, ruleNeedsFacts, existingPowerFactsOf, factsFromSlotKey } from '../../packages/client/src/utils/existingPowerOptions.ts';

test('the rule texts of the live data are read token by token', () => {
  const p = parseExistingPowerCategory;
  assert.deepEqual(p('Arcane'), { powerIds: null, usage: null, kind: null, classIds: [], keywords: ['arcane'], action: null, unread: [] });
  assert.deepEqual(p('martial,encounter'), { powerIds: null, usage: 'encounter', kind: null, classIds: [], keywords: ['martial'], action: null, unread: [] });
  assert.deepEqual(p('encounter,ID_FMP_CLASS_8'), { powerIds: null, usage: 'encounter', kind: null, classIds: ['ID_FMP_CLASS_8'], keywords: [], action: null, unread: [] });
  assert.deepEqual(p('Utility,Daily Usage'), { powerIds: null, usage: 'daily', kind: 'utility', classIds: [], keywords: [], action: null, unread: [] });
  assert.deepEqual(p('Daily Usage,arcane'), { powerIds: null, usage: 'daily', kind: null, classIds: [], keywords: ['arcane'], action: null, unread: [] });
  assert.deepEqual(p('Encounter usage,weapon'), { powerIds: null, usage: 'encounter', kind: null, classIds: [], keywords: ['weapon'], action: null, unread: [] });
  assert.deepEqual(p('arcane,at-will,standard action'), { powerIds: null, usage: 'at-will', kind: null, classIds: [], keywords: ['arcane'], action: 'standard action', unread: [] });
  assert.deepEqual(p('ID_FMP_POWER_4541|ID_FMP_POWER_10889|ID_FMP_POWER_620').powerIds, ['ID_FMP_POWER_4541', 'ID_FMP_POWER_10889', 'ID_FMP_POWER_620']);
  // What no fact answers is kept apart and never narrows the list: a named category, "!miss", a pact's name.
  assert.deepEqual(p('!miss,arcane,encounter').unread, ['!miss']);
  assert.deepEqual(p('ID_FMP_CLASS_7,daily,Vestige Pact').unread, ['Vestige Pact']);
  assert.equal(ruleNarrows(p('Practiced Reliability')), false);
  assert.equal(ruleNarrows(p('Arcane Fundamentals')), false);
  assert.equal(ruleNeedsFacts(p('ID_FMP_POWER_4541|ID_FMP_POWER_10889')), false, 'a list of ids needs no lookup');
  assert.equal(ruleNeedsFacts(p('daily,arcane')), true);
});

const C = [
  { id: 'ID_P_DAILY_ATTACK', name: 'Fireball' }, { id: 'ID_P_DAILY_UTILITY', name: 'Mass Fly' },
  { id: 'ID_P_ENC_UTILITY', name: 'Shield' }, { id: 'ID_P_ENC_ATTACK', name: 'Burning Hands' }, { id: 'ID_P_UNKNOWN', name: 'Granted Thing' },
];
const FACTS = {
  ID_P_DAILY_ATTACK: { usage: 'daily', kind: 'attack', classId: 'ID_FMP_CLASS_9', keywords: ['Arcane', 'Fire', 'Implement'], action: 'standard action' },
  ID_P_DAILY_UTILITY: { usage: 'daily', kind: 'utility', classId: 'ID_FMP_CLASS_9', keywords: ['Arcane'], action: 'standard action' },
  ID_P_ENC_UTILITY: { usage: 'encounter', kind: 'utility', classId: 'ID_FMP_CLASS_9', keywords: ['Arcane', 'Force'], action: 'immediate interrupt' },
  ID_P_ENC_ATTACK: { usage: 'encounter', kind: 'attack', classId: 'ID_FMP_CLASS_53', keywords: ['Arcane', 'Fire', 'Weapon'], action: 'standard action' },
} as const;
const names = (rule: string, facts: Record<string, unknown> = FACTS, keep?: string) =>
  filterExistingPowersByRule(C, parseExistingPowerCategory(rule), facts as never, keep).map(c => c.name);

test('Lorekeeper\'s Revelation ("Utility,Daily Usage") offers the daily utility, not the daily attacks', () => {
  assert.deepEqual(names('Utility,Daily Usage'), ['Mass Fly', 'Granted Thing']);
});

test('usage, keyword, class and action each narrow; a power with no known facts always stays; the saved pick stays', () => {
  assert.deepEqual(names('Daily Usage,arcane'), ['Fireball', 'Mass Fly', 'Granted Thing']);
  assert.deepEqual(names('Encounter usage,weapon'), ['Burning Hands', 'Granted Thing']);
  assert.deepEqual(names('ID_FMP_CLASS_53,encounter'), ['Burning Hands', 'Granted Thing']);
  assert.deepEqual(names('arcane,encounter,standard action'), ['Burning Hands', 'Granted Thing']);
  assert.deepEqual(names('Encounter usage,weapon', FACTS, 'ID_P_DAILY_ATTACK'), ['Fireball', 'Burning Hands', 'Granted Thing']);
  // No facts at all (offline): nothing is hidden.
  assert.equal(names('Daily Usage,arcane', {}).length, C.length);
  // A named category narrows nothing.
  assert.equal(names('Practiced Reliability').length, C.length);
});

test('a list of power ids is exact, with or without facts', () => {
  // Warlord's Chains: three warlord powers by id; the character knows two of them and something else.
  const known = [{ id: 'ID_FMP_POWER_4541', name: 'Commander\'s Strike' }, { id: 'ID_FMP_POWER_620', name: 'Wolf Pack Tactics' }, { id: 'ID_FMP_POWER_1', name: 'Something Else' }];
  const rule = parseExistingPowerCategory('ID_FMP_POWER_4541|ID_FMP_POWER_10889|ID_FMP_POWER_620');
  assert.deepEqual(filterExistingPowersByRule(known, rule, {}).map(c => c.name), ['Commander\'s Strike', 'Wolf Pack Tactics']);
  assert.deepEqual(filterExistingPowersByRule(known, rule, {}, 'ID_FMP_POWER_1').length, 3, 'the saved pick stays');
});

test('facts come from an entry-details row, and a pick\'s slot says its usage and kind before any lookup', () => {
  assert.deepEqual(existingPowerFactsOf({ keywords: ['Divine', 'Radiant'], fields: { Class: 'ID_FMP_CLASS_2', 'Power Type': 'Attack', 'Power Usage': 'Daily', 'Action Type': 'Standard action' } }),
    { usage: 'daily', kind: 'attack', classId: 'ID_FMP_CLASS_2', keywords: ['Divine', 'Radiant'], action: 'standard action' });
  assert.deepEqual(existingPowerFactsOf({ keywords: null, fields: { Keywords: 'Arcane, Teleportation', 'Power Type': 'Utility', 'Power Usage': 'At-Will' } }),
    { usage: 'at-will', kind: 'utility', classId: null, keywords: ['Arcane', 'Teleportation'], action: null });
  assert.deepEqual(factsFromSlotKey('Daily:1'), { usage: 'daily', kind: 'attack' });
  assert.deepEqual(factsFromSlotKey('At-Will:0'), { usage: 'at-will', kind: 'attack' });
  assert.deepEqual(factsFromSlotKey('Utility:2'), { kind: 'utility' });
  assert.deepEqual(factsFromSlotKey('Other:0'), {});
});

test('both pickers use the shared rule filter (source anchors)', async () => {
  const { readFileSync } = await import('node:fs');
  const inline = readFileSync('packages/client/src/components/builder/InlineChoices.vue', 'utf8');
  assert.match(inline, /filterExistingPowersByRule\(candidates, rule, facts, selectedId\)/);
  const powers = readFileSync('packages/client/src/components/builder/steps/PowersStep.vue', 'utf8');
  assert.match(powers, /filterExistingPowersByRule\(candidates, rule, facts, savedInternal\)/);
  assert.match(powers, /class="existing-pick-row" :data-focus-key="existingChoiceKey\(sel\)"/);
});
