/**
 * 0.8.365 (lane F, item 7e — left by lane K2): a trigger about the hero's own attack that names the defense the attack
 * targets carries it (`filter.vs`, which the engine's hit and miss events check).
 *  - "When you miss with an attack against Will" was refused whole (no reader took "against Will").
 *  - Terrifying Insight (ID_FMP_CLASS_FEATURE_512): "When you make an attack roll against Will, you can roll twice and use
 *    the higher result. If you do so and the attack misses, you are dazed until the end of your next turn." — the daze rode
 *    every miss; "the attack" is the one the sentence before named, so the miss is a miss against Will.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-365-trigger-defense.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';

test('a miss or hit head that names the defense carries it', () => {
  assert.deepEqual(parseTriggerText('When you miss with an attack against Will', 'you'), { when: 'missed', who: 'self', filter: { vs: ['will'] } });
  assert.deepEqual(parseTriggerText('Whenever you hit an enemy with an attack against Fortitude or Reflex', 'you'), { when: 'hit', who: 'self', filter: { vs: ['fort', 'ref'] } });
  // No defense named: no filter (unchanged).
  assert.deepEqual(parseTriggerText('When you miss with an attack', 'you'), { when: 'missed', who: 'self' });
});

test('Terrifying Insight: the daze waits for a miss against Will, not any miss', () => {
  const c = compileFeature({
    id: 'ti', name: 'Terrifying Insight', kind: 'pathFeature',
    text: 'When you make an attack roll against Will, you can roll twice and use the higher result. If you do so and the attack misses, you are dazed until the end of your next turn.',
  }, { level: 16, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 18, cha: 10 } } as Parameters<typeof compileFeature>[1]);
  const t = c.triggers.find(x => x.when === 'missed');
  assert.ok(t, JSON.stringify(c.triggers));
  assert.deepEqual(t!.filter, { vs: ['will'] });
  assert.equal(c.notAutomated.length, 0, c.notAutomated.join(' | '));
});
