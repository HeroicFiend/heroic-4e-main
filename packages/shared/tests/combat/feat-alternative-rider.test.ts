/**
 * 0.8.285 — "If the attack already X, instead Y" is a rider on the previous sentence, not an event.
 *
 * Four delve reports on gauntlet seed 3627268437 (tracker UxUFV5Om02OzKuASYLGf,
 * 9GIgSqJtxdyrfXfKAnTU, 7FHao4XyLkEIddegwfXS, Glk6ftPhLLBAiadswwus): a level 15 monk with Crack the Mountain
 * and Dazing Fist walked past a Human Sailor, an Angel of Valorous Death and a Consumptive Parasite — all
 * minions — and each died on its own opportunity attack. The feats' second sentences ("If the attack already
 * slows the enemy, you instead slide the enemy 2 squares", "If the attack already dazes the enemy, it instead
 * deals 5 extra damage") were read by the trigger grammar's catch-all as "an enemy attacks you", so every
 * swing at the monk slid the attacker and dealt it 5 damage. The head's subject is THE ATTACK the sentence
 * before named — the monk's own daily hit — and the grammar has no predicate for "already slows", so the
 * line fails loud instead.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/feat-alternative-rider.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type FeatureInput } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/compileMonster.js';
import type { AbilityKey } from '../../src/combat/types.js';

const AB = { str: 14, con: 14, dex: 20, int: 10, wis: 18, cha: 10 } as Record<AbilityKey, number>;
const feat = (name: string, text: string): FeatureInput => ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, kind: 'feat', text, hasBuilderRules: false, level: null });
const compile = (f: FeatureInput) => compileFeature(f, { level: 15, abilities: AB, className: 'monk' });

describe('0.8.285 — a head led by "the attack" is not an "enemy attacks you" trigger', () => {
  it('"If the attack already slows the enemy, …" parses to no event', () => {
    assert.equal(parseTriggerText('If the attack already slows the enemy', 'you'), null);
    assert.equal(parseTriggerText('if the attack already dazes the enemy', 'you'), null);
  });

  it('an enemy attacking you still is one', () => {
    const t = parseTriggerText('when an enemy attacks you', 'you');
    assert.equal(t?.when, 'attacked');
  });

  it('Crack the Mountain: the daily-hit slow fires, the slide alternative never fires on being attacked', () => {
    const c = compile(feat('Crack the Mountain', 'When you hit an enemy with a daily attack power, the enemy is also slowed (save ends). If the attack already slows the enemy, you instead slide the enemy 2 squares.'));
    assert.ok(!c.triggers.some(t => t.when === 'attacked'), JSON.stringify(c.triggers));
    const hit = c.triggers.find(t => t.when === 'hit');
    assert.ok(hit, JSON.stringify(c.triggers));
    assert.deepEqual(hit!.filter?.usage, ['daily']);
    assert.ok(hit!.then.effects?.some(e => e.kind === 'condition' && e.condition === 'slowed'));
  });

  it('Dazing Fist: nothing fires on being attacked; the 5 extra damage is not dealt to attackers', () => {
    const c = compile(feat('Dazing Fist', 'When you hit an enemy with a daily attack power, you also daze the enemy (save ends). If the attack already dazes the enemy, it instead deals 5 extra damage.'));
    assert.ok(!c.triggers.some(t => t.when === 'attacked'), JSON.stringify(c.triggers));
    assert.ok(!c.triggers.some(t => t.then.effects?.some(e => e.kind === 'damage')), JSON.stringify(c.triggers));
    // The alternative sentence is noted, not silently dropped.
    assert.ok(c.lines.some(l => /already dazes/.test(l.text) && l.verdict !== 'automated'), JSON.stringify(c.lines));
  });
});
