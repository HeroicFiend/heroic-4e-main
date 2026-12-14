import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canSelectHybridClass, type HybridClassOption } from '../../packages/client/src/utils/hybridClassChoices.js';

// Live entries verified 2026-09-08, including null prerequisites on the other half.
const options: HybridClassOption[] = [
  { internalId: 'ID_FMP_HYBRID_CLASS_894', name: 'Hybrid Sentinel', prereqs: '!ID_FMP_CLASS_126, !ID_FMP_HYBRID_CLASS_442' },
  { internalId: 'ID_FMP_HYBRID_CLASS_442', name: 'Hybrid Druid', prereqs: null },
  { internalId: 'ID_CDJ_HYBRID_CLASS_40003', name: 'Hybrid Blackguard', prereqs: '!ID_FMP_HYBRID_CLASS_354, !ID_CDJ_HYBRID_CLASS_40004' },
  { internalId: 'ID_CDJ_HYBRID_CLASS_40004', name: 'Hybrid Cavalier', prereqs: '!ID_FMP_HYBRID_CLASS_354, !ID_CDJ_HYBRID_CLASS_40003' },
  { internalId: 'ID_FMP_HYBRID_CLASS_354', name: 'Hybrid Paladin', prereqs: null },
  { internalId: 'ID_CDJ_HYBRID_CLASS_40006', name: 'Hybrid Binder', prereqs: '!ID_FMP_CLASS_7, !ID_FMP_HYBRID_CLASS_358' },
  { internalId: 'ID_FMP_HYBRID_CLASS_358', name: 'Hybrid Warlock', prereqs: null },
];
const key0 = 'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0';
const key1 = 'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:1';
for (const [a, b] of [[0, 1], [2, 3], [2, 4], [3, 4], [5, 6]]) {
  test(`${options[a].name}/${options[b].name} rejected in either selection order`, () => {
    assert.equal(canSelectHybridClass(options, { [key0]: options[a].internalId }, key1, options[b].internalId), false);
    assert.equal(canSelectHybridClass(options, { [key1]: options[b].internalId }, key0, options[a].internalId), false);
  });
}
test('legal Binder combinations remain available', () => {
  for (const index of [0, 1, 2, 3, 4]) {
    assert.equal(canSelectHybridClass(options, { [key0]: options[index].internalId }, key1, options[5].internalId), true);
  }
});
test('replacement excludes its old slot, duplicate sibling is rejected', () => {
  const state = { [key0]: options[0].internalId, [key1]: options[5].internalId };
  assert.equal(canSelectHybridClass(options, state, key0, options[1].internalId), true);
  assert.equal(canSelectHybridClass(options, state, key0, options[5].internalId), false);
});
test('stale selection cannot pass after sibling changes; saved state is never mutated', () => {
  const state = { [key0]: options[0].internalId, [key1]: options[5].internalId };
  assert.equal(canSelectHybridClass(options, state, key0, options[1].internalId), true);
  state[key1] = options[0].internalId;
  const before = { ...state };
  assert.equal(canSelectHybridClass(options, state, key0, options[1].internalId), false);
  assert.deepEqual(state, before);
});
test('first pick, unrelated choices and unavailable metadata', () => {
  assert.equal(canSelectHybridClass(options, { 'Class Feature:other': options[1].internalId }, key0, options[0].internalId), true);
  assert.equal(canSelectHybridClass([], {}, key0, options[0].internalId), false);
  assert.equal(canSelectHybridClass([{ internalId: 'old-cache', name: 'Old cache' }], {}, key0, 'old-cache'), false);
  assert.equal(canSelectHybridClass(options, { [key1]: 'unknown' }, key0, options[0].internalId), false);
});
test('UI preserves saved picks and gates manual and automatic selection', () => {
  const source = readFileSync(new URL('../../packages/client/src/components/builder/InlineChoices.vue', import.meta.url), 'utf8');
  assert.ok(source.includes('o.internalId === store.resolvedChoices[key]'));
  assert.ok(source.includes('if (!canResolveOption(group.key, optionId)) return;'));
  assert.ok(source.includes('if (canResolveOption(g.key, g.options[0].id))'));
  const lookup = readFileSync(new URL('../../packages/server/src/services/builder.ts', import.meta.url), 'utf8');
  assert.match(lookup.slice(lookup.indexOf('export async function getClassOptions'), lookup.indexOf('export async function getParagonPathOptions')), /prereqs: r.prereqs/);
});
