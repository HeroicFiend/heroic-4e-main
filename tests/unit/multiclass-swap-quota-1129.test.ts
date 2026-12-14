/**
 * utils/multiclassSwapQuota.ts (zkYg1hhH — the power-swap feats let "as many powers of the second class as
 * you want"). Data as prod serves it (2026-11-29): Novice Power ID_FMP_FEAT_339 carries 29 rows
 * `replace name="encounter swap" Level="1…29" optional multiclass="Encounter"`; Acolyte (340) utility, Adept (341) daily.
 * The picks are the reporter's (hybrid bard|cleric, Initiate of the Old Faith = druid): Encounter:0 Insect Swarm
 * (Novice swap), Encounter:3 Grasping Claws (Initiate's own druid at-will, in a druid-scoped Encounter slot).
 * Verified in a headless browser on the reporter's character: each swap group names the power holding its swap, and a
 * second druid encounter power added to the save is reported, not removed.
 *
 * Run: node --import tsx --test tests/unit/multiclass-swap-quota-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { multiclassPicksByUsage, swapOfferOpen, swapOverflow, swapQuotaByUsage } from '../../packages/client/src/utils/multiclassSwapQuota.ts';

const rows = (src: string, usage: string, n = 29) => Array.from({ length: n }, () => ({ multiclass: usage, sourceEntryId: src }));
const REPLACEMENTS = [...rows('ID_FMP_FEAT_339', 'Encounter'), ...rows('ID_FMP_FEAT_340', 'Utility'), ...rows('ID_FMP_FEAT_341', 'Daily'),
  { sourceEntryId: 'ID_INTERNAL_LEVEL_5', multiclass: null }];
const PICKS = {
  'Encounter:0': { name: 'Insect Swarm', className: 'Druid' },
  'Encounter:1': { name: 'Allied Accuracy', className: 'Cleric' },
  'Encounter:3': { name: 'Grasping Claws', className: 'Druid' },
  'Utility:2': { name: 'Winter Storm', className: 'Druid' },
};

test('one power per swap feat, whatever the number of level rows', () => {
  const q = swapQuotaByUsage(REPLACEMENTS);
  assert.equal(q.get('encounter'), 1);
  assert.equal(q.get('utility'), 1);
  assert.equal(q.get('daily'), 1);
  assert.equal(q.get('at-will'), undefined);
  assert.equal(swapQuotaByUsage([...REPLACEMENTS, ...rows('ID_OTHER_SWAP', 'Encounter', 1)]).get('encounter'), 2);
});

test('the swap is held by Insect Swarm: other slots lose the druid list, its own slot keeps it', () => {
  const q = swapQuotaByUsage(REPLACEMENTS);
  const picks = multiclassPicksByUsage(PICKS, ['Druid'], new Set(['Encounter:3']));
  assert.deepEqual(picks.get('encounter')?.map(p => p.key), ['Encounter:0'], "Initiate's druid-scoped slot is not a swap");
  assert.equal(swapOfferOpen('Encounter', 'Encounter:0', q, picks), true);
  assert.equal(swapOfferOpen('Encounter', 'Encounter:1', q, picks), false);
  assert.equal(swapOfferOpen('Daily', 'Daily:0', q, picks), true, 'the daily swap is unused');
  assert.equal(swapOfferOpen('At-Will', 'At-Will:0', q, picks), false, 'no swap feat for at-wills');
  assert.deepEqual(swapOverflow(q, picks), []);
});

test('a saved build holding two is reported, not changed', () => {
  const q = swapQuotaByUsage(REPLACEMENTS);
  const picks = multiclassPicksByUsage({ ...PICKS, 'Encounter:1': { name: 'Second', className: 'Druid' } }, ['Druid'], new Set(['Encounter:3']));
  assert.deepEqual(swapOverflow(q, picks), [{ usage: 'encounter', allowed: 1, names: ['Insect Swarm', 'Second'] }]);
  // A druid at-will that came another way (no at-will swap) is not an overflow.
  const atw = multiclassPicksByUsage({ 'At-Will:2': { name: 'Grasping Claws', className: 'Druid' } }, ['Druid']);
  assert.deepEqual(swapOverflow(q, atw), []);
});

test('the Powers step filters with it and says so', () => {
  const src = fs.readFileSync('packages/client/src/components/builder/steps/PowersStep.vue', 'utf8');
  assert.match(src, /!swapOfferOpen\(activeUsage\.value, slotKey\(activeUsage\.value, activeSlotIndex\.value\), swapQuota\.value, multiclassPicks\.value\)/);
  assert.match(src, /data-testid="swap-overflow"/);
});
