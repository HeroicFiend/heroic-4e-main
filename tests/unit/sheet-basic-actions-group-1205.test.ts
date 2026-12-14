/**
 * (mKZD36FJ): "Split the basic powers into their own power dropdown." The five basic attacks everyone has and
 * Second Wind sat among the class at-wills and encounter powers on the Digital, Dense and Classic sheets. They now get
 * a "Basic Actions" group, listed first and collapsed until opened (remembered in preferences.basicActionsOpen); a
 * class power usable as a basic attack stays with the class powers.
 *
 * Run: node --import tsx --test tests/unit/sheet-basic-actions-group-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitUniversalActions, isUniversalAction, BASIC_ACTIONS_GROUP, UNIVERSAL_ACTION_IDS } from '../../packages/client/src/utils/basicActions.ts';

const src = (rel: string) => fs.readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

const P = (id: string, name: string, usage = 'At-Will') => ({ id, name, usage });

test('the six universal actions are the six Level1Rules powers the export writes', () => {
  const xml = src('export/exportDnd4eXml.ts');
  for (const id of UNIVERSAL_ACTION_IDS) assert.ok(xml.includes(`'${id}'`), id);
  assert.equal(UNIVERSAL_ACTION_IDS.size, 6);
});

test('basics leave At-Will and Encounter for their own group, listed first, in the printed order', () => {
  const groups = {
    'At-Will': [
      P('ID_INTERNAL_POWER_OPPORTUNITY_ATTACK', 'Opportunity Attack'),
      P('ID_FMP_POWER_1', 'Eldritch Blast'), // usable as a ranged basic attack — a class power, stays
      P('ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', 'Melee Basic Attack'),
      P('ID_INTERNAL_POWER_GRAB_ATTACK', 'Grab Attack'),
    ],
    'Encounter': [P('ID_KDM_POWER_SECOND_WIND', 'Second Wind', 'Encounter'), P('ID_FMP_POWER_2', 'Hellish Rebuke', 'Encounter')],
    'Daily': [P('ID_FMP_POWER_3', 'Curse of the Dark Dream', 'Daily')],
    'Utility': [],
  };
  const out = splitUniversalActions(groups);
  assert.deepEqual(Object.keys(out), [BASIC_ACTIONS_GROUP, 'At-Will', 'Encounter', 'Daily', 'Utility']);
  assert.deepEqual(out[BASIC_ACTIONS_GROUP].map(p => p.name), ['Melee Basic Attack', 'Grab Attack', 'Opportunity Attack', 'Second Wind']);
  assert.deepEqual(out['At-Will'].map(p => p.name), ['Eldritch Blast']);
  assert.deepEqual(out['Encounter'].map(p => p.name), ['Hellish Rebuke']);
  assert.equal(out[BASIC_ACTIONS_GROUP][3].usage, 'Encounter', 'Second Wind keeps its own usage on its card');
});

test('no basics → no group; a real compendium id that is not one of the six is never matched by name', () => {
  assert.deepEqual(Object.keys(splitUniversalActions({ 'At-Will': [P('ID_FMP_POWER_9', 'Cleave')] })), ['At-Will']);
  assert.equal(isUniversalAction({ id: 'ID_FMP_POWER_77', name: 'Second Wind' }), false);
  assert.equal(isUniversalAction({ id: 'local-row', name: 'Second Wind' }), true);
  assert.equal(isUniversalAction({ id: 'x', internalId: 'ID_INTERNAL_POWER_BULL_RUSH_ATTACK', name: 'Bull Rush Attack' }), true);
});

test('the sheets read the split groups and start Basic Actions collapsed, remembered in preferences', () => {
  assert.match(src('composables/useSheetPowerCards.ts'), /const out = splitUniversalActions\(groups\);/);
  const collapse = src('composables/useSheetGroupCollapse.ts');
  assert.match(collapse, /new Set<string>\(prefs\.basicActionsOpen \? \[\] : \[BASIC_ACTIONS_GROUP\]\)/);
  assert.match(collapse, /if \(group === BASIC_ACTIONS_GROUP\) prefs\.basicActionsOpen = !collapsedGroups\.has\(group\);/);
  assert.match(src('stores/preferences.ts'), /const basicActionsOpen = ref<boolean>\(stored\.basicActionsOpen === true\);/);
  for (const f of ['pages/SheetResponsivePage.vue', 'pages/SheetClassicPage.vue', 'pages/SheetDensePage.vue']) {
    assert.match(src(f), /const \{ collapsedGroups, toggleGroup \} = useSheetGroupCollapse\(\);/, f);
  }
});
