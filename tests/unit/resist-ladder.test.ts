/**
 * 0.8.358 — a resistance that "improves to" a value at each tier (interpreter/resistLadder.ts).
 *
 * The rules below are the Character Builder's own, copied from the import; each expectation is the entry's
 * printed text. Before: Earthspur Deepminer read 2 / 5 / 10 and Poisoned Soul 5 / 15 (their rungs added up).
 *
 * Run: node --import tsx --test tests/unit/resist-ladder.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { resistLadderAsSteps } from '../../packages/shared/src/interpreter/resistLadder.js';
import type { RuleNode } from '../../packages/shared/src/types.js';

const add = (attrs: Record<string, string>): RuleNode => ({ tag: 'statadd', attrs });
/** What the handler's sum comes to at a tier: every ungated node, and each gated one the tier meets. */
function total(rules: RuleNode[], tier: 'heroic' | 'paragon' | 'epic'): number {
  const met = (req: string) => req === '' || (/^(paragon tier|11 level)$/i.test(req) && tier !== 'heroic') || (/^(epic tier|21 level)$/i.test(req) && tier === 'epic');
  return resistLadderAsSteps(rules).filter(n => /^resist:/.test(n.attrs.name) && met(n.attrs.requires ?? '')).reduce((s, n) => s + parseInt(n.attrs.value, 10), 0);
}

describe('a typed resistance written as the value it improves to', () => {
  it('Calimshan: resist 4 fire, 7 at 11th level, 10 at 21st', () => {
    const rules = [
      add({ name: 'resist:fire', type: 'resist', value: '+4' }),
      add({ name: 'resist:fire', type: 'resist', value: '+7', requires: 'Paragon Tier' }),
      add({ name: 'resist:fire', type: 'resist', value: '+10', requires: 'Epic Tier' }),
      add({ name: 'Endurance Misc', value: '+5', condition: 'due to thirst' }),
    ];
    assert.deepEqual([total(rules, 'heroic'), total(rules, 'paragon'), total(rules, 'epic')], [4, 7, 10]);
    assert.equal(resistLadderAsSteps(rules)[3], rules[3], 'other nodes are the same objects');
    assert.equal(rules[1].attrs.value, '+7', 'the entry\'s own rules are not changed');
  });

  it('Earthspur Deepminer: resist 2 necrotic, 3 at 11th, 5 at 21st — and Poisoned Soul: 5 poison, 10 at 21st', () => {
    const deepminer = [
      add({ name: 'resist:necrotic', type: 'resist', value: '+2' }),
      add({ name: 'resist:necrotic', type: 'resist', value: '+3', requires: 'Paragon Tier' }),
      add({ name: 'resist:necrotic', type: 'resist', value: '+5', requires: 'Epic Tier' }),
    ];
    assert.deepEqual([total(deepminer, 'heroic'), total(deepminer, 'paragon'), total(deepminer, 'epic')], [2, 3, 5]);
    const soul = [
      add({ name: 'resist:poison', type: 'resist', value: '+5' }),
      add({ name: 'resist:poison', type: 'resist', value: '+10', requires: 'Epic Tier' }),
    ];
    assert.deepEqual([total(soul, 'heroic'), total(soul, 'paragon'), total(soul, 'epic')], [5, 5, 10]);
  });

  it('two kinds of damage in one entry are two ladders', () => {
    const rules = [
      add({ name: 'resist:cold', type: 'resist', value: '+5' }),
      add({ name: 'resist:fire', type: 'resist', value: '+3' }),
      add({ name: 'resist:cold', type: 'resist', value: '+10', requires: '11 level' }),
      add({ name: 'resist:fire', type: 'resist', value: '+6', requires: '11 level' }),
    ];
    const steps = resistLadderAsSteps(rules).map(n => n.attrs.value);
    assert.deepEqual(steps, ['+5', '+3', '+5', '+3']);
  });

  it('left as written: steps that already add up, alternatives, conditions, anything not strictly rising', () => {
    const same = (rules: RuleNode[]) => assert.equal(resistLadderAsSteps(rules), rules);
    // Cold Adaptation: 5 / 10 / 15, untyped +5 three times.
    same([add({ name: 'resist:cold', value: '+5' }), add({ name: 'resist:cold', value: '+5', requires: 'Paragon Tier' }), add({ name: 'resist:cold', value: '+5', requires: 'Epic Tier' })]);
    // Akanûl: 2 / 3 / 5 written as +2, +1, +2, untyped.
    same([add({ name: 'resist:cold', value: '+2' }), add({ name: 'resist:cold', value: '+1', requires: 'Paragon Tier' }), add({ name: 'resist:cold', value: '+2', requires: 'Epic Tier' })]);
    // Firedancer: "if you already have fire resistance, it instead increases by 5" — zero / non-zero alternatives.
    same([
      add({ name: 'resist:fire', type: 'resist', zero: 'true', value: '+5' }), add({ name: 'resist:fire', type: 'resist', value: '+5', 'non-zero': 'true' }),
      add({ name: 'resist:fire', type: 'resist', zero: 'true', value: '+5', requires: '11 level' }), add({ name: 'resist:fire', type: 'resist', value: '+5', 'non-zero': 'true', requires: '11 level' }),
    ]);
    // Stone Band: the second value is behind a condition in words, not a tier.
    same([add({ name: 'resist:critical hits', type: 'resist', value: '+5' }), add({ name: 'resist:critical hits', type: 'resist', value: '+10', condition: 'if you\'ve reached at least one milestone today' })]);
    // Guarded Mind as imported: +10 then +5, neither gated — not a rising ladder, not touched.
    same([add({ name: 'resist:psychic', type: 'resist', value: '+10' }), add({ name: 'resist:psychic', type: 'resist', value: '+5' })]);
    // A value that is another stat's name.
    same([add({ name: 'resist:fire', type: 'resist', value: '+Arid Desert Resist' }), add({ name: 'resist:fire', type: 'resist', value: '+Arid Desert Resist', requires: 'Epic Tier' })]);
    // A first rung that is itself gated.
    same([add({ name: 'resist:fire', type: 'resist', value: '+5', requires: 'Paragon Tier' }), add({ name: 'resist:fire', type: 'resist', value: '+10', requires: 'Epic Tier' })]);
    same([]);
  });

  it('the same rules array is rewritten once', () => {
    const rules = [add({ name: 'resist:fire', type: 'resist', value: '+4' }), add({ name: 'resist:fire', type: 'resist', value: '+7', requires: 'Paragon Tier' })];
    assert.equal(resistLadderAsSteps(rules), resistLadderAsSteps(rules));
  });
});
