/**
 * Target-line parser tests.
 * Run with: npx tsx --test packages/shared/src/__tests__/targetLine.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTargetLine, missMeansHalfDamage } from '../rules/targetLine.js';

describe('parseTargetLine', () => {
  it('each creature = everyone, self if in area (fireball)', () => {
    assert.deepEqual(parseTargetLine('Each creature in the area'), { kind: 'creatures', self: 'ifInArea' });
    assert.deepEqual(parseTargetLine('Each creature in burst'), { kind: 'creatures', self: 'ifInArea' });
  });

  it('each enemy = hostile only', () => {
    assert.deepEqual(parseTargetLine('Each enemy in burst'), { kind: 'enemies', self: 'never' });
    assert.deepEqual(parseTargetLine('One or two enemies'), { kind: 'enemies', self: 'never' });
    assert.deepEqual(parseTargetLine('One enemy'), { kind: 'enemies', self: 'never' });
  });

  it('each ally = friendly, caster excluded', () => {
    assert.deepEqual(parseTargetLine('Each ally in burst'), { kind: 'allies', self: 'never' });
  });

  it('you and each ally = friendly including caster', () => {
    assert.deepEqual(parseTargetLine('You and each ally in burst'), { kind: 'allies', self: 'always' });
    assert.deepEqual(parseTargetLine('You and all allies in the burst'), { kind: 'allies', self: 'always' });
  });

  it('other than you excludes the caster', () => {
    assert.deepEqual(parseTargetLine('Each creature in burst other than you'), { kind: 'creatures', self: 'never' });
  });

  it('triggered powers pick their side from the trigger word', () => {
    assert.deepEqual(parseTargetLine('The triggering enemy'), { kind: 'enemies', self: 'never' });
    assert.deepEqual(parseTargetLine('The triggering ally in burst'), { kind: 'allies', self: 'never' });
    assert.deepEqual(parseTargetLine('The triggering creature'), { kind: 'creatures', self: 'never' });
  });

  it('follow-up attack targets are hostile', () => {
    assert.deepEqual(parseTargetLine('The enemy you hit'), { kind: 'enemies', self: 'never' });
    assert.deepEqual(parseTargetLine('The enemy you missed'), { kind: 'enemies', self: 'never' });
    assert.deepEqual(parseTargetLine('The attacking creature'), { kind: 'enemies', self: 'never' });
  });

  it('quantifier variants: willing ally, one or two allies, you or an ally', () => {
    assert.deepEqual(parseTargetLine('One willing ally'), { kind: 'allies', self: 'never' });
    assert.deepEqual(parseTargetLine('One or two allies in burst'), { kind: 'allies', self: 'never' });
    assert.deepEqual(parseTargetLine('You or an ally'), { kind: 'allies', self: 'always' });
    assert.deepEqual(parseTargetLine('Your beast companion in burst'), { kind: 'allies', self: 'never' });
  });

  it('fails soft on odd lines', () => {
    assert.equal(parseTargetLine('Special'), null);
    assert.equal(parseTargetLine(null), null);
    assert.equal(parseTargetLine('One object or unoccupied square'), null);
  });
});

describe('missMeansHalfDamage', () => {
  it('recognizes the standard rider', () => {
    assert.ok(missMeansHalfDamage('Half damage.'));
    assert.ok(missMeansHalfDamage('Half damage, and the target is pushed 1 square.'));
    assert.ok(!missMeansHalfDamage('The target is slowed until the end of your next turn.'));
    assert.ok(!missMeansHalfDamage(null));
  });
});
