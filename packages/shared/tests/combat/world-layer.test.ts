/**
 * Rules battery — the world layer (Session D): traps that swing through the
 * attack pipeline as stationary attackers, the noise they make, surge
 * tolls, per-room round stamps, and replay over a record that includes
 * rejected commands. Contract: ENGINE-SEMANTICS.md (Session D corrections).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, monster, noEv, pathTo, pc, power, rect, runner,
  type Runner,
} from './harness.js';
import { createEncounter, replayEvents, view } from '../../src/combat/index.js';
import type { Battlefield, EncounterObject, EncounterSetup } from '../../src/combat/index.js';

const pid = (r: Runner, id: string): string => r.at(id).powers[0].def.id;

function spearPlate(at: { x: number; y: number }, roomId: string | null = null): EncounterObject {
  return {
    id: 'obj-spears', kind: 'trap', label: 'Spear Gauntlet', cells: [at], hidden: true, perceptionDc: 30, roomId,
    data: { level: 1 },
    trap: {
      power: power({
        id: 'pw-spears', name: 'trap attack', action: 'none', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ref', bonus: 6, kind: 'melee' },
        hit: [{ kind: 'damage', damage: { flat: 7, type: [] } }, { kind: 'condition', condition: 'slowed', duration: 'saveEnds' }],
      }),
      trigger: 'plate', disarmDc: 12, disarmSkill: 'Thievery', armed: true, oneShot: true, attackBonus: 6,
    },
  };
}

/** Two rooms joined by a door at (6,5): hall (cleared) and lair (held). */
function delveMap(): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'closed', rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

describe('Traps as stationary attackers', () => {
  it('a plate springs through the attack pipeline: the roll, the damage and the rider all land', () => {
    // GIVEN — a hero two squares from the plate, table mode
    const r = runner(encounter({
      objects: [spearPlate({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN — 15 + 6 = 21 vs Reflex 13
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 5), cell(5, 5)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'TrapSprung').objectId, 'obj-spears');
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.attackerId, 'obj-spears');
    assert.equal(resolved.targetId, 'hero');
    assert.equal(resolved.outcome, 'hit');
    assert.equal(resolved.total, 21);
    assert.equal(resolved.ca, false, 'an undetected trap gets no combat advantage');
    const dmg = evs(events, 'DamageApplied').find(d => d.targetId === 'hero');
    assert.ok(dmg, 'damage applied');
    assert.equal(dmg.amount, 7);
    assert.equal(dmg.sourceId, 'obj-spears');
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed' && c.duration.kind === 'saveEnds'), true, 'the rider is a real condition');
    noEv(events, 'NotAutomated');
    assert.equal(r.state.objects['obj-spears'].trap?.armed, false, 'one-shot');
    assert.equal(r.state.objects['obj-spears'].hidden, false);
  });

  it('the attacker behind a trap never shows: no turn, no view row, no target, no occupied square', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [spearPlate({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // THEN — it exists as a combatant but nowhere the table looks
    assert.ok(r.state.combatants['obj-spears']);
    assert.equal(r.state.combatants['obj-spears'].kind, 'object');
    assert.equal(r.state.order.includes('obj-spears'), false);
    assert.equal(view(r.state, 'party').combatants.some(c => c.id === 'obj-spears'), false);
    assert.equal(view(r.state, 'enemy').combatants.some(c => c.id === 'obj-spears'), false);
    const atk = r.check({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['obj-spears'] });
    assert.equal(atk.legal, false);
    assert.equal(atk.reasons.some(x => /cannot be targeted/.test(x)), true, atk.reasons.join('; '));
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 5)], mode: 'walk' }).legal, true, 'the plate is walkable');
  });

  it('a trap springing is noise: the room next door grows wary', () => {
    // GIVEN — the plate in the hall, the lair held behind its door
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [spearPlate({ x: 4, y: 5 }, 'hall')],
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
      options: { exploration: true },
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 5), cell(4, 5)) });
    // THEN
    assert.equal(ev(events, 'TrapSprung').objectId, 'obj-spears');
    assert.equal(evs(events, 'Wary').some(w => w.roomId === 'lair'), true);
    assert.equal(r.state.battlefield.rooms.find(x => x.id === 'lair')?.status, 'wary');
    assert.equal(r.at('orc').status.alerted, false, 'wary is not alerted');
    assert.equal(r.state.phase, 'exploration');
  });
});

describe('Surge tolls', () => {
  it('loseSurge spends a surge without healing and counts on the board', () => {
    // GIVEN — a wounded hero with 11 surges
    const r = runner(encounter({
      combatants: [pc('hero', { hp: 20, maxHp: 31, surges: 11 }), monster('orc')],
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'loseSurge' }, label: 'the toll' });
    // THEN
    const lost = ev(events, 'SurgeLost');
    assert.equal(lost.combatantId, 'hero');
    assert.equal(lost.count, 1);
    assert.equal(lost.remaining, 10);
    assert.equal(lost.label, 'the toll');
    assert.equal(r.at('hero').hp, 20);
    assert.equal(r.at('hero').surges, 10);
    assert.equal(r.state.history.thisEncounter.surgesSpent, 1);
    noEv(events, 'Healed');
  });

  it('a hero with no surges left loses nothing', () => {
    const r = runner(encounter({ combatants: [pc('hero', { surges: 0 }), monster('orc')] }));
    r.start();
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'loseSurge' }, label: 'the toll' });
    noEv(events, 'SurgeLost');
    assert.equal(r.state.history.thisEncounter.surgesSpent, 0);
  });
});

describe('Rooms stamp their rounds', () => {
  it('a room records the round it woke and the round it fell', () => {
    // GIVEN — the hero beside the door, a five-hp orc behind it
    const r = runner(encounter({
      battlefield: delveMap(),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall' }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, maxHp: 5 }),
      ],
      options: { exploration: true },
    }));
    r.start();
    // WHEN — opening the door makes contact
    r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    assert.equal(r.at('orc').status.alerted, true);
    const lair = () => r.state.battlefield.rooms.find(x => x.id === 'lair')!;
    assert.equal(lair().alertedRound, 1);
    // …the hero steps in and drops it
    r.untilTurn('hero');
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(7, 5)), mode: 'walk' });
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'RoomCleared').roomId, 'lair');
    assert.equal(lair().clearedRound, 1);
  });
});

describe('Replay over the full record', () => {
  it('re-runs rejected commands too and lands on the live state', () => {
    // GIVEN — a small fight with one illegal command in its record
    const setup: EncounterSetup = {
      seed: 11,
      battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
      objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    };
    const r = runner(createEncounter(setup), 3);
    r.start();
    r.untilTurn('hero');
    const illegal = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['nobody'] });
    assert.equal(illegal.legality.legal, false);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    r.endTurn();
    // WHEN
    const replayed = replayEvents(setup, r.log, r.state.rngLog);
    // THEN
    assert.equal(replayed.rejected.length, 1, 'the illegal command is rejected again');
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
    assert.deepStrictEqual(replayed.state, r.state);
  });
});
