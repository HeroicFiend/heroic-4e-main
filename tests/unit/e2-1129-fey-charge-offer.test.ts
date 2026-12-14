/**
 * 0.8.362 (lane E2) — a user's Fey Charge (s2PipAEZ): the table's offer — which teleport legs a drawn charge path can
 * open with, and whether the hero's fey step is ready.
 *
 * Run: node --import tsx --test tests/unit/e2-1129-fey-charge-offer.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { chargeTeleportSplits, powerReady } from '../../packages/client/src/proving/chargeTeleport.ts';

describe('chargeTeleportSplits', () => {
  it('longest teleport first, at most 5 squares, the rest walked from where it lands', () => {
    const steps = [3, 4, 5, 6, 7, 8, 9].map(x => ({ x, y: 5 }));
    const out = chargeTeleportSplits(steps);
    assert.equal(out.length, 5);
    assert.deepEqual(out[0], { to: { x: 7, y: 5 }, path: [{ x: 8, y: 5 }, { x: 9, y: 5 }], squares: 5 });
    assert.deepEqual(out[4], { to: { x: 3, y: 5 }, path: steps.slice(1), squares: 1 });
  });
  it('a short path may be teleported whole (nothing left to walk)', () => {
    assert.deepEqual(chargeTeleportSplits([{ x: 3, y: 5 }, { x: 4, y: 5 }])[0], { to: { x: 4, y: 5 }, path: [], squares: 2 });
  });
});

describe('powerReady', () => {
  it('reads the bar by name, unexpended only', () => {
    assert.equal(powerReady([{ name: 'Fey Step', expended: false }], 'fey step'), true);
    assert.equal(powerReady([{ name: 'Fey Step', expended: true }], 'fey step'), false);
    assert.equal(powerReady([{ name: 'Fey Steps' }], 'fey step'), false);
    assert.equal(powerReady(null, 'fey step'), false);
  });
});
