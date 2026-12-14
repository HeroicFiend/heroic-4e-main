/**
 * damage:<keyword> statadd normalization — the reversed CB idiom used by
 * the Emergent Primordial rebirth choices ("+3 to damage rolls that include
 * thunder") must land in the "<keyword>:damage" conditional bucket that
 * powerMath's collection reads. Before the alias, the bonus fed a stat
 * nothing consumed (2026-07-31).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createContext, evaluateEntry } from '../../packages/shared/src/interpreter/index.js';
import { computePowerWorkup, type PowerMathInput, type PowerInfo } from '../../packages/shared/src/powerMath.js';

function evalRules(rules: any[]) {
  const ctx = createContext(21);
  evaluateEntry(
    { internalId: 'ID_TEST', name: 'Primordial Rebirth Resist (Thunder)', rules } as any,
    ctx,
    () => null,
  );
  return ctx;
}

test('damage:thunder statadd lands in the thunder:damage bucket', () => {
  const ctx = evalRules([
    { tag: 'statadd', attrs: { name: 'damage:thunder', value: '+3' } },
  ]);
  const bucket = ctx.statBonuses.get('thunder:damage');
  assert.ok(bucket, 'thunder:damage bucket exists');
  assert.equal(bucket![0].value, 3);
  assert.equal(ctx.statBonuses.get('damage:thunder'), undefined, 'reversed name is not kept');
});

test('resist:thunder keeps its own shape (sheet resistance reader)', () => {
  const ctx = evalRules([
    { tag: 'statadd', attrs: { name: 'resist:thunder', type: 'resist', value: '+15', zero: 'true' } },
  ]);
  assert.equal(ctx.stats.get('resist:thunder'), 15);
  assert.equal(ctx.statBonuses.get('thunder:resist'), undefined);
});

test('the normalized bucket applies to a thunder-keyword power workup', () => {
  const ctx = evalRules([
    { tag: 'statadd', attrs: { name: 'damage:thunder', value: '+3' } },
  ]);
  const input: PowerMathInput = {
    level: 21,
    abilityMods: { int: 6 },
    statBonuses: ctx.statBonuses,
    stats: ctx.stats,
    weapon: null,
    implement: null,
  };
  const power: PowerInfo = {
    keywords: ['arcane', 'thunder', 'implement'],
    attackLine: 'Intelligence vs. Fortitude',
    hitLine: '1d6 + Intelligence modifier thunder damage.',
    attackType: 'close',
  };
  const wu = computePowerWorkup(input, power);
  const rebirth = wu.damage?.terms.find(t => t.label.includes('Primordial Rebirth'));
  assert.ok(rebirth, 'rebirth damage term present');
  assert.equal(rebirth!.value, 3);
});
