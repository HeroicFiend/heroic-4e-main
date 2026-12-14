import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAuthoredRule, summarizeAuthoredRule, grantTypeForCategory, STAT_SUGGESTIONS,
} from '../../packages/client/src/utils/ruleNodeAuthoring.ts';

test('statadd validation: name + signed integer value required; tier/level requires only', () => {
  assert.equal(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '+2' } } as any), null);
  assert.equal(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '-1' } } as any), null);
  assert.match(validateAuthoredRule({ tag: 'statadd', attrs: { name: '', value: '+2' } } as any)!, /which stat/);
  assert.match(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '2' } } as any)!, /must look like/);
  assert.equal(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '+1', requires: 'Paragon Tier' } } as any), null);
  assert.equal(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '+1', requires: '11 level' } } as any), null);
  assert.match(validateAuthoredRule({ tag: 'statadd', attrs: { name: 'AC', value: '+1', requires: 'when angry' } } as any)!, /tier or/);
});

test('level-scaled and ability-mod values are authorable', () => {
  // "5 + one-half your level" is two rows on one stat — the value grammar
  // has no arithmetic, so each row must be a shape the interpreter's
  // value-parser understands ("Resist the light").
  const ok = (value: string) =>
    validateAuthoredRule({ tag: 'statadd', attrs: { name: 'resist:radiant', value } } as any);
  assert.equal(ok('+5'), null);
  assert.equal(ok('+HALF-LEVEL'), null);
  assert.equal(ok('+LEVEL'), null);
  assert.equal(ok('+ABILITYMOD(dex)'), null);
  assert.equal(ok('+HALFMOD(Charisma)'), null);
  assert.equal(ok('+MINONEMOD(Constitution)'), null);
  // Free-text stat references stay out: a typo reads 0 in silence.
  assert.match(ok('+Astral Resistance')!, /must look like/);
  assert.match(ok('+HALF-LEVEL + 5')!, /must look like/);
  assert.ok(STAT_SUGGESTIONS.includes('resist:radiant'));
  assert.equal(
    summarizeAuthoredRule({ tag: 'statadd', attrs: { name: 'resist:radiant', value: '+HALF-LEVEL' } } as any),
    '+half your level bonus to resistance to radiant');
});

test('grant validation: target required; type constrained', () => {
  assert.equal(validateAuthoredRule({ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } } as any), null);
  assert.match(validateAuthoredRule({ tag: 'grant', attrs: { name: '' } } as any)!, /what to grant/);
  assert.match(validateAuthoredRule({ tag: 'grant', attrs: { name: 'X', type: 'Banana' } } as any)!, /Unsupported grant type/);
  assert.match(validateAuthoredRule({ tag: 'select', attrs: {} } as any)!, /Unsupported rule tag/);
});

test('summaries read like sentences', () => {
  assert.equal(
    summarizeAuthoredRule({ tag: 'statadd', attrs: { name: 'Fortitude Defense', value: '+2', type: 'Feat', requires: 'Epic Tier' } } as any),
    '+2 Feat bonus to Fortitude Defense (epic tier+)');
  assert.equal(
    summarizeAuthoredRule({ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } } as any, 'Fireball'),
    'Grants Fireball (Power)');
});

test('grant type mapping + suggestion list sanity', () => {
  assert.equal(grantTypeForCategory('power'), 'Power');
  assert.equal(grantTypeForCategory('classFeature'), 'Class Feature');
  assert.equal(grantTypeForCategory('mystery'), 'Power');
  assert.ok(STAT_SUGGESTIONS.includes('Athletics Misc'));
  assert.ok(STAT_SUGGESTIONS.includes('Fortitude Defense'));
});
