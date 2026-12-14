/**
 * 0.8.317 (wJcQWcoA6IepdvNAqx6D): one player, three heroes.
 *
 * The run's record: Travnek's round-4 turn began at 05:12:27 and Thalstan's at 05:12:28, with nothing done in
 * between — the second tap of an End my turn double tap, landing after the card had already followed the turn to
 * Travnek. Then, with Travnek picked again, the card read "Round 4 · your turn" (the seat's turn: Thalstan is the
 * seat's too) and every drag of Travnek went to the engine and came back "it is not Travnek's turn".
 *
 * Run: node --import tsx --test tests/unit/delve-seat-turn-hero.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroHoldsTurn, endTurnTooSoon, END_TURN_SETTLE_MS } from '../../packages/client/src/components/proving/engineUi.ts';

const heroes = ['chavexol', 'travnek', 'thalstan'];

test("the picked hero holds the turn only when it is that hero's", () => {
  assert.equal(heroHoldsTurn({ seatTurn: true, turnId: 'thalstan', heroId: 'thalstan', seatHeroIds: heroes }), true);
  assert.equal(heroHoldsTurn({ seatTurn: true, turnId: 'thalstan', heroId: 'travnek', seatHeroIds: heroes }), false,
    "Thalstan's turn is not Travnek's, though both are the seat's");
});

test("a companion or summon of the seat acting still reads as the owner's turn (unchanged)", () => {
  assert.equal(heroHoldsTurn({ seatTurn: true, turnId: 'wolf', heroId: 'travnek', seatHeroIds: heroes }), true);
});

test("nobody of the seat up: not the hero's turn", () => {
  assert.equal(heroHoldsTurn({ seatTurn: false, turnId: 'orc', heroId: 'travnek', seatHeroIds: heroes }), false);
  assert.equal(heroHoldsTurn({ seatTurn: true, turnId: null, heroId: 'travnek', seatHeroIds: heroes }), false);
});

test('the solo seat is untouched', () => {
  assert.equal(heroHoldsTurn({ seatTurn: true, turnId: 'ann', heroId: 'ann', seatHeroIds: ['ann'] }), true);
});

test('End my turn right after the turn reached the hero is the double tap; after the settle it is a real one', () => {
  const at = 1_000_000;
  assert.equal(endTurnTooSoon(at, at + 150), true);
  assert.equal(endTurnTooSoon(at, at + END_TURN_SETTLE_MS - 1), true);
  assert.equal(endTurnTooSoon(at, at + END_TURN_SETTLE_MS), false);
  assert.equal(endTurnTooSoon(null, at), false, 'no turn seen yet: never blocked');
  assert.equal(endTurnTooSoon(at, at - 5), false, 'a clock that stepped back never blocks');
});
