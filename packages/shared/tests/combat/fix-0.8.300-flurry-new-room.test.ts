/**
 * 0.8.300 (schema 67) — a once-per-round trigger is fresh in the first round of the next room
 * (a user's monk, fifth report on the flurry, trackers Mk0ksxY5qqHngSkoGa4K + eHlbp5JNu3YKvkaj86qX):
 * "vs three minions, I entered, used Blistering Flourish to hit one, killed it and no flurry activated … Next
 * round I did the same thing … flurry correctly finished off the other. Seems to be skipping a round?"
 *
 * The user's three recorded runs show Stone Fist Flurry of Blows firing in room 1 round 1 and never in room 2 or
 * room 3 round 1, then again from round 2. `beginCombat` emits a room's RoundStarted itself and did not clear
 * `triggersFiredThisRound`, so a flurry used in the last round of the previous room was still "used this
 * round" through the whole first round of the next.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.300-flurry-new-room.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';
import type { Battlefield } from '../../src/combat/index.js';
import { arena, cell, encounter, evs, key, monster, pathTo, pc, power, rect, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 22, int: 10, wis: 18, cha: 10 };

/** The seat's flurry card as heroSetup builds it: the compiled once-per-round afterAttack trigger. */
function flurryPower(level: number): PowerDef {
  const data = classFeaturesFor('monk', level, ['Stone Fist Flurry of Blows'], { abilities: AB });
  const trigger = (data.triggers ?? []).find(x => x.feature === 'flurry');
  assert.ok(trigger, 'the flurry trigger compiles');
  return power({
    id: 'pw-flurry', name: 'Stone Fist Flurry of Blows', kind: 'feature', action: 'none', usage: { kind: 'atWill' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, trigger: trigger!,
  });
}

/** Two rooms joined by an open door at (6,5): hall (1,1)…(5,10), lair (7,1)…(10,10). */
function delveMap(): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

const slay = power({
  id: 'pw-slay', name: 'Slay', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 40, type: [] } }],
});

const flurryFired = (events: ReturnType<typeof runner>['log']) =>
  evs(events, 'TriggerFired').filter(e => /Flurry/.test(e.label ?? '')).length;

describe('0.8.300 — the flurry is fresh in the first round of the next room', () => {
  it('fires in room 1 round 1, then again in room 2 round 1 after the walk between them', () => {
    // GIVEN — a monk in the hall beside an alerted guard; an unalerted orc waits in the lair
    const r = runner(encounter({
      battlefield: delveMap(),
      combatants: [
        pc('monk', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, abilities: AB, roomId: 'hall', powers: [slay, flurryPower(15)] }),
        monster('guard', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30, roomId: 'hall', alerted: true }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, roomId: 'lair', alerted: false }),
      ],
      options: { exploration: true },
    }));
    r.start();
    // WHEN — room 1, round 1: the kill fires the flurry (on the corpse, nothing adjacent) and clears the room
    r.d20(15);
    const room1 = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-slay', targetIds: ['guard'] });
    assert.equal(flurryFired(room1), 1, 'room 1: the flurry fires on the hit');
    assert.equal(evs(room1, 'RoomCleared').length, 1);
    assert.equal(r.state.phase, 'exploration');
    // AND — the walk into the lair wakes the orc; combat restarts at round 1 with the monk first
    const walk = r.do({ type: 'Explore', actorId: 'monk', path: pathTo(cell(2, 5), cell(7, 5)) });
    assert.equal(evs(walk, 'RoundStarted').length, 1, 'the lair opens a fresh round 1');
    assert.equal(r.state.round, 1);
    assert.equal(r.turn(), 'monk');
    // The orc was seen through the open door on the first step, so the walk stopped there: close in on foot.
    r.do({ type: 'Move', actorId: 'monk', path: pathTo(r.at('monk').pos, cell(7, 5)), mode: 'walk' });
    r.d20(15);
    const room2 = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-slay', targetIds: ['orc'] });
    // THEN — the previous room's use does not count against this room's first round
    assert.equal(flurryFired(room2), 1, `room 2 round 1: the flurry fires again; saw ${[...new Set(room2.map(e => e.type))].join(',')}`);
    const dmg = evs(room2, 'DamageApplied').filter(e => /Flurry/.test(e.label ?? ''));
    assert.deepEqual(dmg.map(e => [e.targetId, e.amount]), [['orc', 6]], '3 + Str 3 on the creature the attack hit');
  });
});
