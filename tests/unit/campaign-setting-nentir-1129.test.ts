/**
 * (MPiISatL): "Nentir Vale" as a choice in the character's Campaign Setting. It is 4e's default world: no
 * book or background is filed under it, so choosing it keeps the setting-neutral material and drops the other worlds'.
 *
 * Run: node --import tsx --test tests/unit/campaign-setting-nentir-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CAMPAIGN_SETTINGS, SETTING_LABEL, fitsSetting, settingOf } from '../../packages/shared/src/rules/campaignSetting.ts';

test('Nentir Vale is offered, first, with a label', () => {
  assert.equal(CAMPAIGN_SETTINGS[0].id, 'nentir');
  assert.match(CAMPAIGN_SETTINGS[0].label, /^Nentir Vale/);
  assert.equal(SETTING_LABEL.nentir, 'Nentir Vale');
});

test('a Nentir Vale character sees the general material and not another world\'s', () => {
  assert.equal(fitsSetting('any', 'nentir'), true);
  assert.equal(fitsSetting(settingOf({ campaign: 'General' }), 'nentir'), true);
  assert.equal(fitsSetting(settingOf({ campaign: 'Eberron' }), 'nentir'), false);
  assert.equal(fitsSetting(settingOf({ campaign: 'Forgotten Realms' }), 'nentir'), false);
  assert.equal(fitsSetting(settingOf({ sourceBook: 'Dark Sun Campaign Setting' }), 'nentir'), false);
});

test('the store accepts it (it checks the id against CAMPAIGN_SETTINGS) and the Details step lists CAMPAIGN_SETTINGS', () => {
  const store = fs.readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  assert.match(store, /settingWorldIds = CAMPAIGN_SETTINGS\.map\(c => c\.id as string\)/);
  const details = fs.readFileSync(new URL('../../packages/client/src/components/builder/steps/DetailsStep.vue', import.meta.url), 'utf8');
  assert.match(details, /v-for="c in CAMPAIGN_SETTINGS"/);
});
