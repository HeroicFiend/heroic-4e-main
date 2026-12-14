/**
 * Themes and backgrounds by campaign setting (cBOm1MGLDPOHpLsToO6l, 0.8.326). The corpus check
 * on 2026-09-29 filed the 119 themes as 11 Dark Sun, 41 Forgotten Realms, 2 Eberron, 3 Planescape, 2 Ravenloft
 * and 60 for any world; these are its hand-checkable cases.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { settingOf, fitsSetting } from '../../packages/shared/src/rules/campaignSetting.js';

test('a whole-world source book decides', () => {
  assert.equal(settingOf({ sourceBook: 'Dark Sun Campaign Setting' }), 'darksun');
  assert.equal(settingOf({ sourceBook: 'Neverwinter Campaign Guide' }), 'realms');
  assert.equal(settingOf({ sourceBook: "Eberron Player's Guide" }), 'eberron');
  assert.equal(settingOf({ sourceBook: "Forgotten Realms Player's Guide" }), 'realms');
  assert.equal(settingOf({ sourceBook: 'Heroes of the Elemental Chaos' }), 'any');
});

test('a background\'s own Campaign field comes first', () => {
  assert.equal(settingOf({ campaign: 'Dark Sun', sourceBook: 'Dragon Magazine 390' }), 'darksun');
  assert.equal(settingOf({ campaign: 'Neverwinter' }), 'realms');
  assert.equal(settingOf({ campaign: 'City of Waterdeep' }), 'realms');
  assert.equal(settingOf({ campaign: 'General', sourceBook: 'Eberron Player\'s Guide' }), 'any');
});

test('place names only one world has', () => {
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 390', text: 'You escaped the sorcerer-kings of Athas.' }), 'darksun');
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 426', text: 'Across Khorvaire, the dragonmarked houses…' }), 'eberron');
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 416', text: 'The mists of Ravenloft took you.' }), 'ravenloft');
  // Common words that are not a world: "realms", and Tyr (an Athasian city AND a Faerûnian god).
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 399', text: 'You travel the mortal realms in the name of Tyr.' }), 'any');
  // The Sentinel Marshal sits in a Realms issue but is Eberron by its own text.
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 407', text: 'Sentinel Marshals of House Deneith ride across Khorvaire and Sharn.' }), 'eberron');
});

test('a one-world Dragon theme article, when the text names no place', () => {
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 405', text: 'A knight of the isles.' }), 'realms');
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 414', text: 'Your faction believes…' }), 'planescape');
  assert.equal(settingOf({ sourceBook: 'Dragon Magazine 399', text: 'An alchemist.' }), 'any');
});

test('what shows for a chosen setting: that world and the general entries', () => {
  assert.equal(fitsSetting('darksun', 'darksun'), true);
  assert.equal(fitsSetting('any', 'darksun'), true);
  assert.equal(fitsSetting(undefined, 'darksun'), true);
  assert.equal(fitsSetting('realms', 'darksun'), false);
  assert.equal(fitsSetting('realms', null), true);
  assert.equal(fitsSetting('realms', 'any'), true);
});
