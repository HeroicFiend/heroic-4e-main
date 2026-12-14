/**
 * CrQh4utr8wlVlN6sOQH9 ("Lost the action panel"): a hero whose previous fight ended in
 * round 1 walked into the next fight's round 1 with no move action. `startTurn` skips its budget
 * reset when `history.turnStartedRound` already equals the round (the delay/ready re-entry guard),
 * the encounter-end cleanup keeps that field on purpose, and nothing cleared it when the next
 * encounter started its own round-1 clock — so the leftovers of the LAST fight's turn were the
 * whole budget of the new one. Telemetry from the run: "no move action left" on every Move for
 * eighteen minutes, then a retreat.
 *
 * Contract: a new encounter is a fresh clock for every per-round field, this one included.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/pass70-second-fight-fresh-budget.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, key, monster, pathTo, pc, rect, runner, type Runner } from './harness.js';
import type { Battlefield } from '../../src/combat/index.js';

/**
 * Three rooms. The hall (west) opens on the lair through an open door at (6,5); the lair (north-east)
 * opens on the den (south-east) through a CLOSED door at (8,6), so the den's garrison sees nothing of
 * the first fight.
 *
 *   hall = (1,1)…(5,10)   lair = (7,1)…(10,5)   den = (7,7)…(10,10)
 */
function threeRooms(): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  for (let x = 7; x <= 10; x++) if (x !== 8) wall.push(key(x, 6));
  return arena(12, 12, {
    blocked: wall,
    doors: [
      { id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] },
      { id: 'door-den', cells: [{ x: 8, y: 6 }], state: 'closed', lockDc: 15, forceDc: 18, rooms: ['lair', 'den'] },
    ],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 5), status: 'held', members: [] },
      { id: 'den', cells: rect(7, 7, 10, 10), status: 'held', members: [] },
    ],
  });
}

function delve(): Runner {
  const r = runner(encounter({
    battlefield: threeRooms(),
    combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall' }),
      monster('orcA', { pos: { x: 10, y: 2, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, hp: 20, maxHp: 20 }),
      monster('orcB', { pos: { x: 10, y: 9, elev: 0 }, initiativeBonus: 0, roomId: 'den', alerted: false, hp: 20, maxHp: 20 }),
    ],
    options: { exploration: true },
  }));
  r.start();
  return r;
}

/** Advance through monster turns until the hero acts (monsters with no powers just end their turns). */
function untilHero(r: Runner): void {
  for (let i = 0; i < 12 && r.turn() !== 'hero'; i++) r.endTurn();
  assert.equal(r.turn(), 'hero', 'the hero gets a turn');
}

describe('A second fight starts with a fresh action budget (CrQh4utr8wlVlN6sOQH9)', () => {
  it('a hero who spent the move action in a round-1 fight has it back in the next fight\'s round 1', () => {
    // GIVEN — the hero walks into the lair; its garrison wakes and combat begins (round 1)
    const r = delve();
    r.do({ type: 'Explore', actorId: 'hero', path: [...pathTo(cell(2, 5), cell(7, 5)), cell(7, 4)] });
    assert.equal(r.at('orcA').status.alerted, true, 'the lair is alerted');
    assert.equal(r.state.round, 1);
    untilHero(r);
    // …and spends the move action of that round-1 turn (one square east along the y=5 corridor,
    // wherever the alert stopped the walk)
    const p0 = r.at('hero').pos;
    r.do({ type: 'Move', actorId: 'hero', path: [cell(p0.x + 1, p0.y)] });
    assert.equal(r.at('hero').actions.move, 0, 'the move action is spent in the first fight');

    // WHEN — the first fight ends in round 1 (the host finishes the orc), then the den is opened
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orcA', effect: { kind: 'damage', damage: { flat: 100, type: [] } }, sourceId: 'hero' });
    assert.equal(r.at('orcA').status.dead, true);
    assert.notEqual(r.state.phase, 'combat', 'the first fight is over');
    // Exploration is free: walk up to the den's door, then open it.
    const p1 = r.at('hero').pos;
    r.do({ type: 'Explore', actorId: 'hero', path: [...pathTo(cell(p1.x, p1.y), cell(7, 5)), cell(8, 5)].filter(c => !(c.x === p1.x && c.y === p1.y)) });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 8, y: 5 });
    r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-den' });
    // A door may only make the room beyond wary; if so, stepping through it is what wakes the garrison.
    if (r.state.phase === 'exploration' || r.state.phase === 'cleared') r.do({ type: 'Explore', actorId: 'hero', path: [cell(8, 6), cell(8, 7)] });
    assert.equal(r.at('orcB').status.alerted, true, 'the den wakes');
    assert.equal(r.state.phase === 'combat' || r.state.phase === 'surprise', true, 'the second fight is on');
    assert.equal(r.state.round, 1, 'the second fight starts its own round 1');
    untilHero(r);

    // THEN — the second fight's first turn has the whole budget
    const hero = r.at('hero');
    assert.equal(hero.actions.move, 1, 'move action back');
    assert.equal(hero.actions.standard, 1, 'standard action back');
    assert.equal(hero.actions.minor, 1, 'minor action back');
    // and the Move the player pressed is legal
    const h = r.at('hero').pos;
    const legality = r.check({ type: 'Move', actorId: 'hero', path: [cell(h.x + 1, h.y)] });
    assert.equal(legality.legal, true, legality.reasons.join('; '));
  });
});
