/**
 * (mKZD36FJ): "Split the basic powers into their own power dropdown." The sheets got a Basic Actions group in
 * 0.8.363 (lane B2, sheet-basic-actions-group-1205); the table's power list (components/vtt/PowerBar.vue) now has the
 * same group, built by the same helper (splitUniversalActions), listed first and closed until the player opens it, and
 * remembered with the same preference (preferences.basicActionsOpen) — open it on the sheet and it is open at the table.
 *
 * Run: node --import tsx --test tests/unit/table-basic-actions-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitUniversalActions, BASIC_ACTIONS_GROUP } from '../../packages/client/src/utils/basicActions.ts';

const bar = fs.readFileSync(new URL('../../packages/client/src/components/vtt/PowerBar.vue', import.meta.url), 'utf8');

test('the power bar builds its groups with splitUniversalActions and lists Basic Actions first', () => {
  assert.match(bar, /import \{ BASIC_ACTIONS_GROUP, splitUniversalActions \} from '\.\.\/\.\.\/utils\/basicActions\.js'/);
  assert.match(bar, /splitUniversalActions<VttPower>\(\{\s*atwill: props\.atWillPowers, encounter: props\.encounterPowers, daily: props\.dailyPowers, utility: props\.utilityPowers,/);
  // pushed before the usage groups
  const i = bar.indexOf("out.push({ key: 'basic'");
  const j = bar.indexOf('for (const g of USAGE_GROUPS)');
  assert.ok(i > 0 && j > i, 'Basic Actions is pushed before the usage groups');
});

test('the group is closed until opened, and the choice is the sheets\' preference', () => {
  assert.match(bar, /const basicOpen = computed\(\(\) => prefs\.basicActionsOpen\);/);
  assert.match(bar, /function toggleBasic\(\): void \{ prefs\.basicActionsOpen = !prefs\.basicActionsOpen; \}/);
  assert.match(bar, /<div v-if="!g\.basic \|\| basicOpen" class="group-cards">/);
  assert.match(bar, /data-testid="basic-actions-toggle"[\s\S]{0,40}@click="toggleBasic"/);
  assert.match(bar, /:aria-expanded="basicOpen"/);
});

test('the helper moves exactly the six universal actions and keeps a class power used as a basic attack', () => {
  const p = (id: string, name: string) => ({ id, name });
  const split = splitUniversalActions({
    atwill: [p('ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', 'Melee Basic Attack'), p('ID_FMP_POWER_1', 'Eldritch Blast'), p('ID_FMP_POWER_2', 'Cleave')],
    encounter: [p('ID_KDM_POWER_SECOND_WIND', 'Second Wind'), p('ID_FMP_POWER_3', 'Spinning Sweep')],
    daily: [], utility: [],
  });
  assert.deepEqual(Object.keys(split)[0], BASIC_ACTIONS_GROUP);
  assert.deepEqual(split[BASIC_ACTIONS_GROUP].map(x => x.name), ['Melee Basic Attack', 'Second Wind']);
  assert.deepEqual(split.atwill.map(x => x.name), ['Eldritch Blast', 'Cleave']);
  assert.deepEqual(split.encounter.map(x => x.name), ['Spinning Sweep']);
});

test('the Cards panel\'s character list (a DM running a character) has the same group and the same preference', () => {
  const panel = fs.readFileSync(new URL('../../packages/client/src/components/vtt/PowerCardsPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /splitUniversalActions<VttPower>\(\{/);
  assert.match(panel, /\{ \.\.\.g\(BASIC_ACTIONS_GROUP, 'at-will', split\[BASIC_ACTIONS_GROUP\] \?\? \[\]\), basic: true \}/);
  assert.match(panel, /@click="prefs\.basicActionsOpen = !prefs\.basicActionsOpen"/);
  assert.match(panel, /v-for="row in \(grp\.basic && !prefs\.basicActionsOpen \? \[\] : grp\.rows\)"/);
});
