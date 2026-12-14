/**
 * 0.8.314 — (Discord): "the last attack that cleared a room could be the rest of the
 * missing log entries."
 *
 * 0.8.308 fixed one half of that (two swings folded into one row). This is the other half, end to end
 * through the real engine: a hit that drops the LAST monster of a room must still write its own attack row,
 * with the roll and the damage, and that row must come BEFORE the room-cleared row — a reader scrolling the
 * feed has to see the blow that did it above the announcement that it worked.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, key, monster, pc, power, rect, runner } from './harness.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';

const slay = power({
  id: 'pw-slay', name: 'Finishing Blow', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '2d6', flat: 40, type: [] } }],
});

/** One room the party fights in, with a wall so the room is a real region. */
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

describe('the attack that clears a room reaches the log (0.8.314)', () => {
  it('emits AttackResolved before RoomCleared, and the log keeps the attack row above it', () => {
    // GIVEN — a hero standing beside the last living monster of the lair
    const state = encounter({
      battlefield: oneRoom(),
      combatants: [
        pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, powers: [slay] }),
        monster('guard', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 10, roomId: 'lair', alerted: true }),
      ],
    });
    state.battlefield.rooms[1].members = ['guard'];
    const r = runner(state);
    r.start();
    // WHEN — the blow lands and kills the garrison
    r.d20(18);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-slay', targetIds: ['guard'] });

    // THEN — both events are there, in that order
    const seq = events.map(e => e.body.type);
    const atk = seq.indexOf('AttackResolved');
    const cleared = seq.indexOf('RoomCleared');
    assert.ok(atk >= 0, `no AttackResolved: ${seq.join(', ')}`);
    assert.ok(cleared >= 0, `no RoomCleared: ${seq.join(', ')}`);
    assert.ok(atk < cleared, `the attack must resolve before the room clears: ${seq.join(', ')}`);
    assert.equal(evs(events, 'AttackResolved')[0].outcome !== 'miss', true);

    // …and the log projection keeps that order, with the roll and the damage on the attack row.
    const rows = combatLogFromEvents(r.state, events, { side: 'party' });
    const attackRow = rows.findIndex(x => x.entry.power?.name === 'Finishing Blow');
    const clearedRow = rows.findIndex(x => /Room cleared/i.test(x.entry.note ?? ''));
    assert.ok(attackRow >= 0, rows.map(x => `${x.entry.kind}:${x.entry.note ?? x.entry.power?.name}`).join(' | '));
    assert.ok(clearedRow >= 0, rows.map(x => `${x.entry.kind}:${x.entry.note ?? x.entry.power?.name}`).join(' | '));
    assert.ok(attackRow < clearedRow, 'the attack row must sit above the room-cleared row');
    const target = rows[attackRow].entry.targets?.[0];
    assert.ok(target, 'the attack row names its target');
    assert.equal(target!.name, 'guard');
    assert.ok((target!.damage?.total ?? 0) > 0, 'the attack row carries its damage');
    assert.ok(target!.roll, 'the attack row carries its damage roll text');
  });

  it('the same is true when the kill also ends the encounter', () => {
    // GIVEN — the last monster in the whole fight
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [slay] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 10 }),
    ] }));
    r.start();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-slay', targetIds: ['orc'] });
    // THEN
    const seq = events.map(e => e.body.type);
    assert.ok(seq.indexOf('AttackResolved') >= 0, seq.join(', '));
    assert.ok(seq.indexOf('AttackResolved') < seq.indexOf('EncounterCleared'), seq.join(', '));
    const rows = combatLogFromEvents(r.state, events, { side: 'party' });
    assert.ok(rows.some(x => x.entry.power?.name === 'Finishing Blow'), rows.map(x => x.entry.note).join(' | '));
  });
});
