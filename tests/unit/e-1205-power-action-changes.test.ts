/**
 * 0.8.363 (lane E) — a user's Quick Wild Shape (IAPhojSU): "You can use your wild shape power as a free action during
 * your turn." The feature compiler reads the sentence (`powerActions`); the seat rewrites the named card's action.
 *
 * Run: node --import tsx --test tests/unit/e-1205-power-action-changes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { applyPowerActionChanges } from '../../packages/client/src/proving/heroSetup.ts';

const card = (name: string, action: string) => ({ id: name, name, action, usage: { kind: 'atWill' }, keywords: [], kind: 'feature', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [], effect: [] }) as never;

describe('applyPowerActionChanges', () => {
  it("Wild Shape becomes a free action on the hero's own turn; the other cards are left alone", () => {
    const powers = [card('Wild Shape', 'minor'), card('Magic Stones', 'standard')] as Array<{ name: string; action: string; ownTurnOnly?: boolean }>;
    const lines: never[] = [];
    applyPowerActionChanges(powers as never, [{ power: 'wild shape', action: 'free', ownTurnOnly: true, source: 'Quick Wild Shape' }], lines);
    assert.equal(powers[0].action, 'free');
    assert.equal(powers[0].ownTurnOnly, true);
    assert.equal(powers[1].action, 'standard');
    assert.equal(lines.length, 1);
  });

  it('a hybrid copy of the card is the same power; a change never makes a card dearer', () => {
    const powers = [card('Wild Shape (Hybrid)', 'minor'), card('Fey Step', 'free')] as Array<{ name: string; action: string }>;
    applyPowerActionChanges(powers as never, [
      { power: 'wild shape', action: 'free', source: 'x' },
      { power: 'fey step', action: 'minor', source: 'y' },
    ], []);
    assert.equal(powers[0].action, 'free');
    assert.equal(powers[1].action, 'free');
  });
});
