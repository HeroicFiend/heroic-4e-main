/**
 * 0.8.363 (lane E) — a user's Formless Predator "Moose" (ticket NXh6logEM16WqX4exFBW):
 * Fluid Form (ID_FMP_CLASS_FEATURE_3507, prod text): "Choose a 1st-level at-will attack power that you know. That power
 * gains the beast form keyword while you are in beast form." The build's pick: resolvedChoices
 * "Power:ID_FMP_CLASS_FEATURE_3507" = "ID_FMP_POWER_14498" (Magic Stones). The pick gets "Beast Form (in beast form)".
 *
 * Run: node --import tsx --test tests/unit/e-1205-fluid-form-keyword.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectKeywordGrants } from '../../packages/client/src/proving/selectKeywordGrants.js';

const FLUID_FORM = { id: 'ID_FMP_CLASS_FEATURE_3507', name: 'Fluid Form', text: 'Choose a 1st-level at-will attack power that you know. That power gains the beast form keyword while you are in beast form.' };

test("Fluid Form: Moose's pick (Magic Stones) gets the beast form keyword held only in beast form", () => {
  const got = selectKeywordGrants([FLUID_FORM], [], { 'Power:ID_FMP_CLASS_FEATURE_3507': 'ID_FMP_POWER_14498' });
  assert.deepEqual([...got.entries()], [['ID_FMP_POWER_14498', { keywords: ['Beast Form (in beast form)'], source: 'Fluid Form' }]]);
});

test('the same shape without a condition adds the keyword outright; a condition other than beast form adds nothing', () => {
  const plain = { id: 'F1', name: 'Plain', text: 'Choose an at-will attack power that you know. That power gains the beast form keyword.' };
  assert.deepEqual(selectKeywordGrants([plain], [], { 'Power:F1': 'P1' }).get('P1')?.keywords, ['Beast Form']);
  const other = { id: 'F2', name: 'Other', text: 'Choose an at-will attack power that you know. That power gains the fire keyword while you are bloodied.' };
  assert.equal(selectKeywordGrants([other], [], { 'Power:F2': 'P2' }).size, 0);
});

test('no pick, no feature id, or no choices: nothing', () => {
  assert.equal(selectKeywordGrants([FLUID_FORM], [], {}).size, 0);
  assert.equal(selectKeywordGrants([{ ...FLUID_FORM, id: undefined }], [], { 'Power:ID_FMP_CLASS_FEATURE_3507': 'x' }).size, 0);
  assert.equal(selectKeywordGrants([FLUID_FORM], [], null).size, 0);
});
