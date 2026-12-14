/**
 * Update 2 (W1-PENALTY): the by-hand table's hit-effect reader (packages/shared/src/rules/hitEffects.ts) and a clock
 * that names the card's own creature. A monster's card says "until the end of the goblin's next turn"; the reader knew
 * "your", "its" and "the caster's" only, so no rider of a monster's hit with such a clock was ever applied at the
 * by-hand table — found when the probe's monster lowered a character's AC and nothing landed.
 *
 * Run: node --import tsx --test tests/unit/u2-monster-clock.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseHitEffects } from '../../packages/shared/src/rules/hitEffects.js';

const read = (s: string) => parseHitEffects(s).map(e => ({ id: e.conditionId ?? e.kind, clock: e.duration?.type ?? null, ...(e.bonuses ? { bonuses: e.bonuses } : {}) }));

describe('Update 2 — a monster\'s card names itself in its clocks', () => {
  it('a condition until the end of the goblin\'s next turn', () => {
    assert.deepEqual(read("2d6 + 3 damage, and the target is dazed until the end of the goblin's next turn."), [{ id: 'dazed', clock: 'untilEndOfNextTurn' }]);
  });
  it('a name of several words, a typographic apostrophe, the start of the turn', () => {
    assert.deepEqual(read('1d8 + 4 damage, and the target is slowed until the start of the hobgoblin warcaster’s next turn.'), [{ id: 'slowed', clock: 'untilStartOfNextTurn' }]);
  });
  it('the report\'s shape: a defense penalty on whoever is hit, to one defense', () => {
    assert.deepEqual(read("1 damage and the target takes a -2 penalty to AC until the end of the goblin's next turn"), [{ id: 'powerDefPenalty', clock: 'untilEndOfNextTurn', bonuses: { ac: -2 } }]);
  });
  it('combat advantage granted until the wolf\'s next turn ends', () => {
    assert.deepEqual(read("the target grants combat advantage until the end of the wolf's next turn"), [{ id: 'grantingAdvantage', clock: 'untilEndOfNextTurn' }]);
  });
  it('a leading clock: "Until the end of the ogre\'s next turn, the target takes a –2 penalty to all defenses"', () => {
    assert.deepEqual(read('Until the end of the ogre’s next turn, the target takes a –2 penalty to all defenses.'), [{ id: 'powerDefPenalty', clock: 'untilEndOfNextTurn', bonuses: { all: -2 } }]);
  });
});

describe('Update 2 — somebody else\'s turn is not that clock (unread, as before)', () => {
  for (const s of [
    "the target is dazed until the end of the target's next turn",
    "the target is dazed until the end of your ally's next turn",
    "the target is immobilized until the end of the triggering enemy's next turn",
    "the target is slowed until the end of the creature's next turn",
    "the target is weakened until the end of the attacker's next turn",
  ]) it(s, () => assert.deepEqual(read(s), []));
});

describe('Update 2 — the clocks it already knew read as they did', () => {
  it('your / its / the caster\'s', () => {
    assert.deepEqual(read('the target is dazed until the end of your next turn'), [{ id: 'dazed', clock: 'untilEndOfNextTurn' }]);
    assert.deepEqual(read('the target is weakened until the end of its next turn'), [{ id: 'weakened', clock: 'untilEndOfNextTurn' }]);
    assert.deepEqual(read("the target is slowed until the start of the caster's next turn"), [{ id: 'slowed', clock: 'untilStartOfNextTurn' }]);
  });
  it('save ends, and the encounter', () => {
    assert.deepEqual(read('the target is dazed (save ends)'), [{ id: 'dazed', clock: 'saveEnds' }]);
    assert.deepEqual(read('the target is slowed until the end of the encounter'), [{ id: 'slowed', clock: 'encounter' }]);
  });
  it('a condition with no clock is still not guessed', () => assert.deepEqual(read('the target is dazed'), []));
});
