/**
 * Hit-effects parser tests (table-complete GAP A).
 * Run with: npx tsx --test packages/shared/src/__tests__/hitEffects.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseHitEffects } from '../rules/hitEffects.js';

describe('parseHitEffects', () => {
  it('condition with save ends', () => {
    const fx = parseHitEffects('2d10 + Intelligence modifier damage, and the target is dazed (save ends).');
    assert.equal(fx.length, 1);
    assert.equal(fx[0].kind, 'condition');
    assert.equal(fx[0].conditionId, 'dazed');
    assert.deepEqual(fx[0].duration, { type: 'saveEnds' });
  });

  it('multiple conditions share the clause duration', () => {
    const fx = parseHitEffects('1d8 damage, and the target is slowed and weakened (save ends).');
    const ids = fx.map(f => f.conditionId).sort();
    assert.deepEqual(ids, ['slowed', 'weakened']);
  });

  it('eont duration', () => {
    const fx = parseHitEffects('The target is immobilized until the end of your next turn.');
    assert.equal(fx[0].conditionId, 'immobilized');
    assert.deepEqual(fx[0].duration, { type: 'untilEndOfNextTurn', whose: 'attacker' });
  });

  it('ongoing damage defaults to save ends', () => {
    const fx = parseHitEffects('The target takes ongoing 5 fire damage (save ends).');
    assert.equal(fx[0].kind, 'ongoing');
    assert.equal(fx[0].amount, 5);
    assert.equal(fx[0].damageType, 'fire');
  });

  it('untyped ongoing', () => {
    const fx = parseHitEffects('the target takes ongoing 10 damage (save ends)');
    assert.equal(fx[0].amount, 10);
    assert.equal(fx[0].damageType, 'untyped');
  });

  it('prone without duration', () => {
    const fx = parseHitEffects('1[W] + Strength modifier damage, and the target is knocked prone.');
    assert.equal(fx[0].conditionId, 'prone');
    assert.equal(fx[0].duration, undefined);
  });

  it('forced movement', () => {
    const fx = parseHitEffects('you slide the target 3 squares, and it is dazed (save ends)');
    const fm = fx.find(f => f.kind === 'forcedMovement');
    assert.deepEqual(fm?.movement, { type: 'slide', distance: 3 });
    assert.ok(fx.some(f => f.conditionId === 'dazed'));
  });

  it('push with up to', () => {
    const fx = parseHitEffects('and the balor pushes the target up to 5 squares');
    assert.deepEqual(fx[0].movement, { type: 'push', distance: 5 });
  });

  it('grabbed lands without a duration (ends by escaping, like prone)', () => {
    const fx = parseHitEffects('2d6 + Strength modifier damage, and the target is grabbed.');
    assert.equal(fx[0].conditionId, 'grabbed');
    assert.equal(fx[0].duration, undefined);
  });

  it('fails closed on conditions with no duration', () => {
    // "is dominated" with no duration marker — can't expire it correctly.
    const fx = parseHitEffects('The target is dominated.');
    assert.equal(fx.length, 0);
  });

  it('fails closed on prose without riders', () => {
    assert.deepEqual(parseHitEffects('3d6 + Charisma modifier damage.'), []);
    assert.deepEqual(parseHitEffects(null), []);
  });
});
