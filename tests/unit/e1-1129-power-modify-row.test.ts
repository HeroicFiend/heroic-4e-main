/**
 * Lane E1 (UtnQLLbf item 3): the seat's reading of a build root's `modify Type="Power"` rule
 * (packages/client/src/proving/powerModifyRow.ts). Initiate of the Faith's two modifies of healing word must reach the
 * card: Power Usage = Daily (a usage override) and Special = "" (erased).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerModifyRow } from '../../packages/client/src/proving/powerModifyRow.js';

test('Initiate of the Faith: Power Usage "Daily" is the card\'s usage', () => {
  assert.deepEqual(powerModifyRow({ name: 'ID_FMP_POWER_1455', type: 'Power', Field: 'Power Usage', value: 'Daily' }, 'ID_FMP_FEAT_333'),
    { key: 'id_fmp_power_1455', row: { field: 'Power Usage', value: 'Daily', usageOverride: true, source: 'ID_FMP_FEAT_333' } });
});

test('Initiate of the Faith: Special "" erases the card\'s Special', () => {
  assert.deepEqual(powerModifyRow({ name: 'ID_FMP_POWER_1455', type: 'Power', Field: 'Special', value: '' }, 'ID_FMP_FEAT_333'),
    { key: 'id_fmp_power_1455', row: { field: 'Special', clearsSpecial: true, source: 'ID_FMP_FEAT_333' } });
});

test('a list addition and a plain replacement read as before', () => {
  assert.deepEqual(powerModifyRow({ name: 'Dragon Breath', type: 'Power', Field: 'Keywords', 'list-addition': 'Fire' }, 'r')?.row,
    { field: 'Keywords', listAddition: 'Fire', source: 'r' });
  assert.deepEqual(powerModifyRow({ name: 'Dragon Breath', type: 'Power', Field: 'Attack Type', value: 'Close blast 3 or 5' }, 'r')?.row,
    { field: 'Attack Type', value: 'Close blast 3 or 5', source: 'r' });
});

test('gated, unnamed, "this", non-power and empty non-Special rules are skipped', () => {
  assert.equal(powerModifyRow({ name: 'Magic Missile', type: 'Power', Field: 'Power Usage', value: 'Encounter', requires: 'x' }, 'r'), null);
  assert.equal(powerModifyRow({ type: 'Power', Field: 'Power Usage', value: 'Encounter', select: 'Dilettante' }, 'r'), null);
  assert.equal(powerModifyRow({ name: 'this', type: 'Power', Field: 'Special', value: '' }, 'r'), null);
  assert.equal(powerModifyRow({ name: 'Healing Word', type: 'Feat', Field: 'Special', value: '' }, 'r'), null);
  assert.equal(powerModifyRow({ name: 'Healing Word', type: 'Power', Field: 'Keywords', value: '' }, 'r'), null);
});
