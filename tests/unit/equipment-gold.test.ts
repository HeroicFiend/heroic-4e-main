import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSpentGold } from '../../packages/client/src/composables/equipmentGold.ts';

test('sums goldCost of bought items', () => {
  assert.equal(computeSpentGold([{ goldCost: 45 }, { goldCost: 15 }]), 60);
});

test('items without goldCost count as 0', () => {
  assert.equal(computeSpentGold([{ goldCost: 45 }, {}]), 45);
});

test('items acquired free are excluded from spend', () => {
  assert.equal(computeSpentGold([
    { goldCost: 45 },
    { goldCost: 500, acquiredFree: true },
    { goldCost: 15 },
  ]), 60);
});

test('empty list spends nothing', () => {
  assert.equal(computeSpentGold([]), 0);
});

test('legacy saved items (no acquiredFree field) still count as bought', () => {
  const legacy = JSON.parse('[{"goldCost":100}]');
  assert.equal(computeSpentGold(legacy), 100);
});
