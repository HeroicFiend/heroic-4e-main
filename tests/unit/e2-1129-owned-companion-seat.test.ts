/**
 * 0.8.362 (lane E2) — a user's wolf companion (MZCJpKooRgEWcgLIKSh3): the delve's drag of a creature the hero owns that
 * acts on its turn, and the tracker row of that creature.
 *
 * Run: node --import tsx --test tests/unit/e2-1129-owned-companion-seat.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ownedCompanionDrag, trackerOrder, type SeatViewCombatant } from '../../packages/client/src/proving/ownedCompanionSeat.ts';

const DRUID: SeatViewCombatant = { id: 'hero-1', name: 'test druid', initiative: 17 };
const WOLF: SeatViewCombatant = { id: 'hero-1-wolf', name: 'Wolf Companion', ownerId: 'hero-1', companion: { acts: 'ownersTurn' }, initiative: 9 };
const ALLY: SeatViewCombatant = { id: 'hero-2', name: 'Ally', initiative: 12 };
const HIRED: SeatViewCombatant = { id: 'comp-1', name: 'Hired blade', ownerId: 'hero-1', companion: { acts: 'ownTurn' }, initiative: 5 };
const ORC: SeatViewCombatant = { id: 'm-1', name: 'Orc', initiative: 20 };
const ALL = [ORC, DRUID, ALLY, WOLF, HIRED];

describe('ownedCompanionDrag', () => {
  it('the owner\'s drag of its wolf on its own turn in combat is a Move of the wolf', () => {
    assert.deepEqual(ownedCompanionDrag(ALL, 'hero-1', 'hero-1-wolf', { inCombat: true, myTurn: true }), { kind: 'move', name: 'Wolf Companion' });
  });
  it('off its turn, or while exploring, it says why instead of "belongs to another player"', () => {
    const off = ownedCompanionDrag(ALL, 'hero-1', 'hero-1-wolf', { inCombat: true, myTurn: false });
    assert.equal(off.kind, 'refuse');
    assert.match((off as { why: string }).why, /acts on your turn/);
    const exploring = ownedCompanionDrag(ALL, 'hero-1', 'hero-1-wolf', { inCombat: false, myTurn: false });
    assert.match((exploring as { why: string }).why, /follows you/);
  });
  it('another seat\'s creature, an ally, a monster or a companion with a turn of its own is not this rule\'s', () => {
    assert.equal(ownedCompanionDrag(ALL, 'hero-2', 'hero-1-wolf', { inCombat: true, myTurn: true }).kind, 'notOwned');
    assert.equal(ownedCompanionDrag(ALL, 'hero-1', 'hero-2', { inCombat: true, myTurn: true }).kind, 'notOwned');
    assert.equal(ownedCompanionDrag(ALL, 'hero-1', 'm-1', { inCombat: true, myTurn: true }).kind, 'notOwned');
    assert.equal(ownedCompanionDrag(ALL, 'hero-1', 'comp-1', { inCombat: true, myTurn: true }).kind, 'notOwned');
  });
});

describe('trackerOrder', () => {
  it('the wolf rides right after its druid at the druid\'s initiative; everything else keeps the engine\'s order', () => {
    const out = trackerOrder(['m-1', 'hero-1', 'hero-2', 'hero-1-wolf', 'comp-1'], ALL);
    assert.deepEqual(out.order, ['m-1', 'hero-1', 'hero-1-wolf', 'hero-2', 'comp-1']);
    assert.deepEqual(out.initiative, { 'hero-1-wolf': 17 });
  });
  it('a creature whose owner is not in the order keeps its place', () => {
    const out = trackerOrder(['m-1', 'hero-1-wolf'], ALL);
    assert.deepEqual(out.order, ['m-1', 'hero-1-wolf']);
    assert.deepEqual(out.initiative, {});
  });
});
