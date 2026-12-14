/**
 * Swordmage Warding — same-TYPED accumulator entries obey 4e stacking at
 * the point of reference (tracker GIDrrNSz). The data encodes
 * +1 and +3 both typed "Swordmage Warding": free hand = 3 (highest), NOT
 * the raw sum's 4. Untyped accumulators (Improved Defenses' +1s) still
 * sum — stat-ref-order.test.ts locks that side.
 * Rules below are VERBATIM from prod ID_FMP_CLASS_FEATURE_629.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createContext, evaluateEntry, getStackedStat, resolveDeferredStatRefs,
  revalidateWearingConditions,
} from '../../packages/shared/src/interpreter/index.js';

const WARDING = {
  internalId: 'ID_FMP_CLASS_FEATURE_629',
  name: 'Swordmage Warding',
  rules: [
    { tag: 'statadd', attrs: { name: 'Swordmage Warding', type: 'Swordmage Warding', value: '+1' } },
    { tag: 'statadd', attrs: { name: 'Swordmage Warding', type: 'Swordmage Warding', value: '+3', 'not-wearing': 'SLOT:off hand' } },
    { tag: 'statadd', attrs: { name: 'AC', value: '+Swordmage Warding', wearing: 'weapon:light blade' } },
    { tag: 'statadd', attrs: { name: 'AC', value: '+Swordmage Warding', wearing: 'weapon:heavy blade' } },
  ],
};

function buildSwordmage(offHandFilled: boolean) {
  const ctx = createContext(1);
  evaluateEntry(WARDING as any, ctx, () => null);
  ctx.equipment.mainHand = { name: 'Longsword', weaponGroups: ['Heavy Blade'] } as any;
  if (offHandFilled) {
    // Non-blade occupant: a light-blade off hand would legitimately
    // activate the light-blade AC ref too — separate concern.
    ctx.equipment.offHand = { name: 'Khopesh haft', weaponGroups: [] } as any;
  }
  revalidateWearingConditions(ctx);
  resolveDeferredStatRefs(ctx);
  return ctx;
}

test('free hand: warding is +3 (typed entries take highest, never 1+3=4)', () => {
  const ctx = buildSwordmage(false);
  assert.equal(ctx.stats.get('Swordmage Warding'), 3, 'accumulator raw slot restacked');
  assert.equal(getStackedStat(ctx, 'AC'), 3, 'AC contribution (typed pool)');
  assert.equal(ctx.stats.get('AC'), 3, 'AC contribution (raw sum)');
});

test('off hand occupied: warding drops to the base +1', () => {
  const ctx = buildSwordmage(true);
  assert.equal(ctx.stats.get('Swordmage Warding'), 1);
  assert.equal(getStackedStat(ctx, 'AC'), 1);
  assert.equal(ctx.stats.get('AC'), 1);
});

test('restack is idempotent across repeated finalize calls', () => {
  const ctx = buildSwordmage(false);
  resolveDeferredStatRefs(ctx);
  resolveDeferredStatRefs(ctx);
  assert.equal(ctx.stats.get('Swordmage Warding'), 3);
  assert.equal(ctx.stats.get('AC'), 3);
});
