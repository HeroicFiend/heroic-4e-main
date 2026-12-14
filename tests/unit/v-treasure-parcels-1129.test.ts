/**
 * lane V (9XbqSppc): "Selected parcels doesn't saved". The planner ticked `distributed` on the campaign's own
 * parcel objects, which `useCampaign` hands out read-only — the set was dropped without a word, the count stayed at
 * "10 of 10" and the write sent the list unchanged. The planner now works on plain copies, row by row.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { copyParcels, toggleParcel, sameParcels } from '../../packages/client/src/utils/treasureParcels.ts';

const vue = createRequire(new URL('../../packages/client/package.json', import.meta.url))('vue') as typeof import('vue');

const sample = () => [
  { id: 'item-0', label: 'Magic item, level 13', distributed: false, suggestion: null },
  { id: 'gold-0', label: '2520 gp (coins, gems, or art)', distributed: false },
];

test('the bug: a tick set on the campaign\'s read-only list does not land', () => {
  const campaign = vue.readonly(vue.ref({ treasureParcels: sample() }));
  const p = campaign.value.treasureParcels[0] as { distributed: boolean };
  const warn = console.warn; console.warn = () => {};
  try { p.distributed = true; } finally { console.warn = warn; }
  assert.equal(campaign.value.treasureParcels[0].distributed, false);
});

test('the fix: plain copies from the read-only list, ticked by replacing the row', () => {
  const campaign = vue.readonly(vue.ref({ treasureParcels: sample() }));
  const local = copyParcels(campaign.value.treasureParcels);
  assert.ok(!vue.isReadonly(local[0]) && !vue.isProxy(local[0]));
  const next = toggleParcel(local, 'item-0');
  assert.equal(next[0].distributed, true);
  assert.equal(local[0].distributed, false, 'nothing mutated');
  assert.equal(next.filter(p => !p.distributed).length, 1, 'the count moves: 1 of 2 still to place');
  assert.deepEqual(copyParcels(next)[0], { id: 'item-0', label: 'Magic item, level 13', distributed: true, suggestion: null });
  assert.ok(!('suggestion' in copyParcels(next)[1]), 'no undefined field written to Firestore');
});

test('copyParcels tolerates junk; sameParcels compares ids, labels and ticks', () => {
  assert.deepEqual(copyParcels(undefined), []);
  assert.deepEqual(copyParcels([null as never, { id: 5 } as never]), []);
  const a = copyParcels(sample());
  assert.ok(sameParcels(a, copyParcels(sample())));
  assert.ok(!sameParcels(a, toggleParcel(a, 'gold-0')));
});

test('TreasureParcels.vue uses the copies and says when a save fails', () => {
  const src = readFileSync(new URL('../../packages/client/src/components/campaign/TreasureParcels.vue', import.meta.url), 'utf8');
  assert.match(src, /const localParcels = ref<Parcel\[\]>\(copyParcels\(props\.parcels\)\);/);
  assert.match(src, /localParcels\.value = toggleParcel\(localParcels\.value, p\.id\);/);
  assert.doesNotMatch(src, /p\.distributed = !p\.distributed/);
  assert.match(src, /treasureParcels: copyParcels\(localParcels\.value\)/);
  assert.match(src, /class="tp-error" role="alert"/);
});
