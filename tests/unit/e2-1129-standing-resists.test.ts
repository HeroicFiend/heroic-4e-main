/**
 * 0.8.362 (lane E2) — a user's Belt of Sonnlinor Righteousness (5HGIt2Ib): the seat keeps a resistance held only in a
 * state ("resist 30 to all damage when you have 0 hit points or fewer") beside the one the hero always has, instead of
 * keeping the higher of the two.
 *
 * Run: node --import tsx --test tests/unit/e2-1129-standing-resists.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { bestStandingResists } from '../../packages/client/src/proving/heroSetup.ts';

describe('bestStandingResists', () => {
  it('a state-scoped resistance does not replace the standing one of the same type', () => {
    const atZero = { kind: 'self.has', condition: 'dying' };
    const out = bestStandingResists([
      { type: 'all', value: 5 },
      { type: 'all', value: 30, predicate: atZero } as never,
      { type: 'all', value: 10, predicate: atZero } as never,
      { type: 'fire', value: 5 }, { type: 'fire', value: 10 },
      { type: 'all', value: 2, whileHolding: 'Weapon of Defense' },
    ]);
    assert.deepEqual(out, [
      { type: 'all', value: 5 },
      { type: 'all', value: 30, predicate: atZero },
      { type: 'fire', value: 10 },
      { type: 'all', value: 2, whileHolding: 'Weapon of Defense' },
    ]);
  });
});
