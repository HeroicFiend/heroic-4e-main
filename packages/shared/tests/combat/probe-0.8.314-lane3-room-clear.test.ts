/**
 * 0.8.314, lane 3 — adversarial probe against the room-clear ordering claim for release 0.8.314.
 *
 * fix-0.8.314-room-clearing-attack-row.test.ts pins the single-target case: a hit that kills the last
 * monster of a room emits AttackResolved before RoomCleared, and the log projection keeps the attack row
 * above the "Room cleared!" row, damage and roll intact.
 *
 * This probe goes after the case that test does not reach: a BURST that kills TWO monsters of the same
 * room in one command. Does the attack row (or rows) still land above RoomCleared, and do BOTH death
 * events survive in a sane order relative to it?
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, monster, pc, power, rect, runner } from './harness.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';

const burst = power({
  id: 'pw-burst', name: 'Concussive Blast', keywords: ['implement', 'thunder'],
  area: { kind: 'areaBurst', size: 2, within: 10 }, targets: { count: 'each', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 30, kind: 'area', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '2d6', flat: 40, type: ['thunder'] } }],
  // Kept out of melee reach of both guards on purpose (below): a ranged/area attack made while adjacent
  // to an enemy provokes its own opportunity attack, which would consume the forced d20s meant for the
  // burst's own rolls and is not what this probe is testing.
});

/** One room the party fights in, with a wall so the room is a real region (same shape as the pinned test). */
function oneRoom() {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y += 1) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

describe('a burst that kills TWO monsters of the last room at once (0.8.314 lane 3)', () => {
  it('both AttackResolved rows precede RoomCleared, and the log keeps both attack rows above it', () => {
    // GIVEN — two low-HP guards, both inside the burst's radius, both the room's only members, neither
    // adjacent to the hero (so the area attack provokes no opportunity attack of its own).
    const state = encounter({
      battlefield: oneRoom(),
      combatants: [
        pc('hero', { pos: { x: 7, y: 1, elev: 0 }, initiativeBonus: 20, powers: [burst] }),
        monster('guardA', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 10, roomId: 'lair', alerted: true }),
        monster('guardB', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 10, roomId: 'lair', alerted: true }),
      ],
    });
    state.battlefield.rooms[1].members = ['guardA', 'guardB'];
    const r = runner(state);
    r.start();
    // WHEN — one burst, both saves/attacks fail, both guards drop in the same command.
    r.d20(20, 20);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-burst', origin: cell(8, 5) });

    // THEN — both guards are dead, and the room is cleared exactly once.
    assert.equal(r.at('guardA').status.dead, true);
    assert.equal(r.at('guardB').status.dead, true);
    const seq = events.map(e => e.body.type);
    const attacks = seq.map((t, i) => (t === 'AttackResolved' ? i : -1)).filter(i => i >= 0);
    const clearedIdx = seq.indexOf('RoomCleared');
    assert.equal(attacks.length, 2, `expected 2 AttackResolved events, saw ${attacks.length}: ${seq.join(', ')}`);
    assert.ok(clearedIdx >= 0, `no RoomCleared: ${seq.join(', ')}`);
    assert.ok(attacks.every(i => i < clearedIdx), `both attacks must resolve before the room clears: ${seq.join(', ')}`);
    assert.equal(evs(events, 'RoomCleared').length, 1, 'the room clears exactly once, not once per kill');

    // …and the log projection keeps BOTH attack rows above the room-cleared row, each carrying its own
    // target's damage and roll.
    const rows = combatLogFromEvents(r.state, events, { side: 'party' });
    const attackRows = rows.filter(x => x.entry.power?.name === 'Concussive Blast');
    const clearedRow = rows.findIndex(x => /Room cleared/i.test(x.entry.note ?? ''));
    assert.ok(clearedRow >= 0, rows.map(x => `${x.entry.kind}:${x.entry.note ?? x.entry.power?.name}`).join(' | '));
    assert.ok(attackRows.length >= 1, 'no attack row for the burst at all');
    const attackRowIndices = rows.map((x, i) => (x.entry.power?.name === 'Concussive Blast' ? i : -1)).filter(i => i >= 0);
    assert.ok(attackRowIndices.every(i => i < clearedRow), 'every attack row must sit above the room-cleared row');
    const targetNames = attackRows.flatMap(x => (x.entry.targets ?? []).map(t => t.name)).sort();
    assert.deepEqual(targetNames, ['guardA', 'guardB'].sort(), `both kills must be named on an attack row above the clear; saw ${JSON.stringify(targetNames)}`);
    for (const row of attackRows) {
      for (const t of row.entry.targets ?? []) {
        assert.ok((t.damage?.total ?? 0) > 0, `${t.name}'s row carries no damage`);
      }
    }
  });
});
