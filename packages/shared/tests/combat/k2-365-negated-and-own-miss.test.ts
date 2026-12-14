/**
 * 0.8.365 (lane K2) — two engine finds from the table's feature scoreboard, by sentence kind.
 *
 *  1. A negated clause names a condition it keeps AWAY ("the dying condition neither causes you to fall unconscious"):
 *     it does not lay that condition.
 *  2. "If you do so and the attack misses" follows the hero's own attack sentence: the subject is the hero (a miss BY
 *     the hero), not an enemy missing the hero.
 *
 * Run: npx tsx --test packages/shared/tests/combat/k2-365-negated-and-own-miss.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type FeatureInput } from '../../src/combat/compileFeature.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey } from '../../src/combat/types.js';

const AB = { str: 16, con: 16, dex: 14, int: 14, wis: 16, cha: 14 } as Record<AbilityKey, number>;
const compile = (name: string, text: string) => compileFeature(
  { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, kind: 'classFeature', text, hasBuilderRules: false, level: null } as FeatureInput,
  { level: 11, abilities: AB, className: 'fighter' },
);
const lays = (v: unknown, cond: string): boolean => JSON.stringify(v).includes(`"condition":"${cond}"`);

describe('K2 365 — a negated clause does not lay its condition', () => {
  it('"the dying condition neither causes you to fall unconscious nor forces you to make death saving throws" lays no unconscious', () => {
    const c = compile('Negated', 'When you drop to 0 hit points or fewer, the dying condition neither causes you to fall unconscious nor forces you to make death saving throws until the end of your next turn.');
    assert.equal(lays(c.triggers, 'unconscious'), false, JSON.stringify(c.triggers));
  });
  it('the positive neighbour still lays it: "you fall unconscious until the end of your next turn"', () => {
    const c = compile('Positive', 'When you drop to 0 hit points or fewer, you fall unconscious until the end of your next turn.');
    assert.equal(lays(c.triggers, 'unconscious'), true, JSON.stringify(c.triggers));
  });
});

describe('K2 365 — the line scoreboard\'s engine column: a penalty to the target\'s attack rolls, a bonus to allies\' defenses', () => {
  const kinds = (t: string, who: 'hit' | 'effect' = 'hit') => JSON.stringify(parseEffectText(t, { who, abilities: AB, sourceLabel: 'X' }));
  it('"the target takes THE -2 penalty to attack rolls until the end of your next turn"', () => {
    assert.match(kinds('The target takes the -2 penalty to attack rolls until the end of your next turn.'), /"kind":"attackPenalty","value":-2,"duration":"eont","who":"target"/);
  });
  it('a condition list, then "takes a -1 penalty to attack rolls, all defenses, skill checks, and ability checks (save ends all)"', () => {
    const j = kinds('In addition, the target is slowed, is weakened, and takes a -1 penalty to attack rolls, all defenses, skill checks, and ability checks (save ends all).');
    for (const re of [/"condition":"slowed"/, /"condition":"weakened"/, /"kind":"attackPenalty","value":-1/, /"which":"all"/, /"applies":"skill"/, /"label":"-1 to ability checks"/]) assert.match(j, re);
    assert.match(j, /"kind":"saveGroup"/);
  });
  it('"can\'t take opportunity actions (save ends)" — the bracketed clock', () => {
    assert.match(kinds('The target can\'t take opportunity actions (save ends).'), /"condition":"noOpportunityActions","duration":"saveEnds"/);
  });
  it('"gains a +2 power bonus to all defenses AND RESIST 5 radiant" keeps the defence bonus', () => {
    const j = kinds('Each ally in the burst gains a +2 power bonus to all defenses and resist 5 radiant until the end of your next turn.', 'effect');
    assert.match(j, /"kind":"defenseBonus","value":2,"which":"all","duration":"eont","who":"eachAllyInArea"/);
    assert.match(j, /"kind":"resist","value":5,"type":"radiant"/);
  });
  it('"each ally THAT can see you gains …" is the allies, not the user', () => {
    const j = kinds('Each ally that can see you gains a +1 power bonus to all defenses until the start of your next turn.', 'effect');
    assert.doesNotMatch(j, /"who":"self"/);
  });
});

describe('K2 365 — "if you do so and the attack misses" is the hero\'s own miss', () => {
  it('the daze rides a miss by the hero (missed / self), not an enemy missing the hero', () => {
    const c = compile('Own Miss', 'When you make an attack roll against Will, you can roll twice and use the higher result. If you do so and the attack misses, you are dazed until the end of your next turn.');
    const t = c.triggers.find(x => lays(x, 'dazed'));
    assert.ok(t, JSON.stringify(c.triggers));
    assert.equal(t.when, 'missed');
    assert.equal(t.who, 'self');
    assert.notEqual(t.when, 'missedBy');
  });
});
