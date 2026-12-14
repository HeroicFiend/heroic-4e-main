/**
 * Rules battery — the delve exploration phase: exploring without an
 * action economy, the alert model that turns exploration into combat,
 * doors and locks, skill checks and secret doors.
 * Contract: ENGINE-SEMANTICS.md (Lifecycle, delve phase machine).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, monster, noEv, pathTo, pc, power, rect, runner,
  type Runner,
} from './harness.js';
import type { Battlefield, EncounterObject, RoomDef } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

const EXPLORE = { exploration: true } as const;

/**
 * Two rooms joined by a door in a wall at x = 6:
 *   hall  = (1,1)…(5,10)   lair = (7,1)…(10,10)
 * The wall runs the full height apart from the door cell at (6,5).
 */
function delveMap(doorState: 'open' | 'closed' | 'locked' = 'closed', rooms?: RoomDef[]): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: doorState, lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }],
    rooms: rooms ?? [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

function delve(build: { doorState?: 'open' | 'closed' | 'locked'; objects?: EncounterObject[]; heroPos?: { x: number; y: number; elev: number }; orcPos?: { x: number; y: number; elev: number }; heroOver?: Parameters<typeof pc>[1] } = {}): Runner {
  const r = runner(encounter({
    battlefield: delveMap(build.doorState ?? 'closed'),
    objects: build.objects ?? [],
    combatants: [
      pc('hero', { pos: build.heroPos ?? { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', ...build.heroOver }),
      monster('orc', { pos: build.orcPos ?? { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
    ],
    options: EXPLORE,
  }));
  r.start();
  return r;
}

describe('Entering the exploration phase', () => {
  it('StartEncounter with exploration enabled opens in the exploration phase', () => {
    // GIVEN
    const r = delve();
    // THEN
    assert.equal(r.state.phase, 'exploration');
    assert.equal(r.state.round, 0);
    assert.equal(r.turn(), null);
  });

  it('a garrison in a held room is not alerted and takes no turns', () => {
    // GIVEN
    const r = delve();
    // THEN
    assert.equal(r.at('orc').status.alerted, false);
    assert.equal(r.state.order.includes('orc'), false);
  });

  it('Explore has no speed cap', () => {
    // GIVEN — a twelve-square walk on a speed of 6
    const r = delve({ heroPos: { x: 1, y: 1, elev: 0 } });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: [...pathTo(cell(1, 1), cell(1, 10)), ...pathTo(cell(1, 10), cell(4, 10))] });
    // THEN
    assert.equal(evs(events, 'ExplorationTick').length >= 1, true);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 10, elev: 0 });
  });

  it('exploration ticks count one per speed of movement', () => {
    // GIVEN — speed 6, a twelve-square path
    const r = delve({ heroPos: { x: 1, y: 1, elev: 0 } });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: [...pathTo(cell(1, 1), cell(1, 10)), ...pathTo(cell(1, 10), cell(4, 10))] });
    // THEN
    assert.equal(ev(events, 'ExplorationTick').ticks, 2);
    assert.equal(r.state.explorationTicks, 2);
  });

  it('Attack is illegal during exploration', () => {
    // GIVEN
    const r = delve();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('EndTurn is illegal during exploration', () => {
    // GIVEN
    const r = delve();
    // WHEN
    const res = r.tryDo({ type: 'EndTurn', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('a short rest is legal during exploration (RC p.263)', () => {
    // GIVEN
    const r = delve();
    // WHEN
    const events = r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(ev(events, 'Rested').kind, 'short');
  });
});

describe('Contact turns exploration into combat', () => {
  it('walking into line of sight of a held room alerts it', () => {
    // GIVEN — the door is open, so the lair is visible down the corridor
    const r = delve({ doorState: 'open' });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 5), cell(5, 5)) });
    // THEN
    const alerted = ev(events, 'Alerted');
    assert.equal(alerted.reason, 'seen');
    assert.equal(alerted.combatantIds.includes('orc'), true);
    assert.equal(r.at('orc').status.alerted, true);
  });

  it('contact rolls initiative and switches the phase to combat', () => {
    // GIVEN
    const r = delve({ doorState: 'open' });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 5), cell(5, 5)) });
    // THEN
    const changed = evs(events, 'PhaseChanged').find(p => p.to === 'combat' || p.to === 'surprise');
    assert.ok(changed, 'the phase moved out of exploration');
    assert.equal(changed.from, 'exploration');
    assert.equal(r.state.order.includes('orc'), true);
    assert.equal(r.state.order.includes('hero'), true);
  });

  it('sighting is mutual: the monster sees the hero too', () => {
    // GIVEN
    const r = delve({ doorState: 'open' });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 5), cell(5, 5)) });
    // THEN
    assert.equal(evs(events, 'Seen').some(s => s.combatantId === 'orc' && s.bySide === 'party'), true);
    assert.equal(r.at('orc').status.seenBy.includes('party'), true);
  });

  it('opening a wary room door alerts its garrison', () => {
    // GIVEN — the lair is already wary
    const r = runner(encounter({
      battlefield: delveMap('closed', [
        { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
        { id: 'lair', cells: rect(7, 1, 10, 10), status: 'wary', members: [] },
      ]),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, roomId: 'hall' }),
        monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
      options: EXPLORE,
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    assert.equal(ev(events, 'Alerted').reason, 'door');
    assert.equal(r.at('orc').status.alerted, true);
  });

  it('opening a door makes the rooms it joins wary', () => {
    // GIVEN — the hero stands beside the door at (6,5)
    const r = delve({ heroPos: { x: 5, y: 5, elev: 0 } });
    // WHEN
    const events = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    const wary = evs(events, 'Wary');
    const alerted = evs(events, 'Alerted');
    assert.ok(wary.length > 0 || alerted.length > 0, 'the noise reached the next room');
  });

  it('damaging an unalerted monster alerts it', () => {
    // GIVEN
    const r = delve({ doorState: 'open' });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 5, type: [] } }, sourceId: 'hero' });
    // THEN
    assert.equal(evs(events, 'Alerted').some(a => a.combatantIds.includes('orc')), true);
    assert.equal(r.at('orc').status.alerted, true);
  });

  it('walking into an unalerted room alerts its garrison', () => {
    // GIVEN — the door is open and the hero steps across the threshold
    const r = delve({ doorState: 'open' });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 5), cell(7, 5)) });
    // THEN
    assert.equal(evs(events, 'Alerted').length >= 1, true);
    assert.equal(r.at('orc').status.alerted, true);
  });
});

describe('Clearing rooms and ending the delve', () => {
  it('clearing the alerted enemies with another room left returns to exploration', () => {
    // GIVEN — one alerted orc in the hall, one asleep in the lair
    const r = runner(encounter({
      battlefield: delveMap('closed'),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, roomId: 'hall', powers: [power({
          id: 'pw-slay', name: 'Slay', keywords: ['weapon'],
          area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
          attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
          hit: [{ kind: 'damage', damage: { flat: 40, type: [] } }],
        })] }),
        monster('guard', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, roomId: 'hall', alerted: true }),
        monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
      options: EXPLORE,
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-slay', targetIds: ['guard'] });
    // THEN
    assert.equal(evs(events, 'RoomCleared').length >= 1, true);
    assert.equal(r.state.phase, 'exploration');
    assert.equal(r.state.outcome, null);
  });

  it('Retreat ends the delve with a retreat outcome', () => {
    // GIVEN
    const r = delve();
    // WHEN
    const events = r.do({ type: 'Retreat', actorId: 'host' });
    // THEN
    assert.equal(ev(events, 'EncounterEnded').outcome, 'retreat');
    assert.equal(r.state.phase, 'ended');
    assert.equal(r.state.outcome, 'retreat');
  });
});

describe('Doors and locks', () => {
  it('OpenDoor opens a closed door', () => {
    // GIVEN — the hero stands beside the door at (6,5)
    const r = delve({ heroPos: { x: 5, y: 5, elev: 0 } });
    // WHEN
    const events = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    assert.equal(ev(events, 'DoorOpened').doorId, 'door-lair');
    assert.equal(r.state.battlefield.doors[0].state, 'open');
  });

  it('CloseDoor closes an open door', () => {
    // GIVEN
    const r = delve({ doorState: 'open', heroPos: { x: 5, y: 5, elev: 0 } });
    // WHEN
    const events = r.do({ type: 'CloseDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    assert.equal(ev(events, 'DoorClosed').doorId, 'door-lair');
    assert.equal(r.state.battlefield.doors[0].state, 'closed');
  });

  it('opening a door in combat costs a minor action', () => {
    // GIVEN — no exploration phase, so the encounter opens in combat
    const r = runner(encounter({
      battlefield: arena(12, 12, { doors: [{ id: 'door-x', cells: [{ x: 4, y: 2 }], state: 'closed' }] }),
      combatants: [
        pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-x' });
    // THEN
    assert.equal(r.at('hero').actions.minor, 0);
  });

  it('PickLock beats the lock DC with Thievery', () => {
    // GIVEN — Thievery +5 against DC 15
    const r = delve({ doorState: 'locked', heroPos: { x: 5, y: 5, elev: 0 }, heroOver: { skills: { Thievery: 5 } } });
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'PickLock', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    const picked = ev(events, 'LockPicked');
    assert.equal(picked.dc, 15);
    assert.equal(picked.total, 17);
    assert.equal(picked.success, true);
  });

  it('a failed PickLock leaves the door locked', () => {
    // GIVEN
    const r = delve({ doorState: 'locked', heroPos: { x: 5, y: 5, elev: 0 }, heroOver: { skills: { Thievery: 0 } } });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'PickLock', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    assert.equal(ev(events, 'LockPicked').success, false);
    assert.equal(r.state.battlefield.doors[0].state, 'locked');
  });

  it('ForceDoor beats the force DC with Athletics', () => {
    // GIVEN — Athletics +6 against DC 18
    const r = delve({ doorState: 'locked', heroPos: { x: 5, y: 5, elev: 0 }, heroOver: { skills: { Athletics: 6 } } });
    // WHEN
    r.d20(14);
    const events = r.do({ type: 'ForceDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    const forced = ev(events, 'DoorForced');
    assert.equal(forced.dc, 18);
    assert.equal(forced.total, 20);
    assert.equal(forced.success, true);
  });
});

describe('Skill checks and secret doors', () => {
  it('SkillCheck reports the roll against its DC', () => {
    // GIVEN — Arcana +7
    const r = delve({ heroOver: { skills: { Arcana: 7 } } });
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Arcana', dc: 15, purpose: 'read the sigils' });
    // THEN
    const checked = ev(events, 'SkillChecked');
    assert.equal(checked.skill, 'Arcana');
    assert.equal(checked.natural, 11);
    assert.equal(checked.total, 18);
    assert.equal(checked.dc, 15);
    assert.equal(checked.success, true);
  });

  it('SkillCheck reports a failure below the DC', () => {
    // GIVEN
    const r = delve({ heroOver: { skills: { Arcana: 0 } } });
    // WHEN
    r.d20(4);
    const events = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Arcana', dc: 15 });
    // THEN
    assert.equal(ev(events, 'SkillChecked').success, false);
  });

  it('exploring within three squares of a secret door finds it on a high passive Perception', () => {
    // GIVEN — passive Perception 10 + 8 = 18 against DC 15
    const secret: EncounterObject = {
      id: 'obj-secret', kind: 'custom', label: 'Secret Door', cells: [{ x: 4, y: 8 }],
      hidden: true, perceptionDc: 15,
    };
    const r = delve({ objects: [secret], heroPos: { x: 2, y: 8, elev: 0 }, heroOver: { perception: 8, skills: { Perception: 8 } } });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 8), cell(3, 8)) });
    // THEN
    assert.equal(ev(events, 'SecretFound').objectId, 'obj-secret');
    assert.equal(r.state.objects['obj-secret'].hidden, false);
  });

  it('a low passive Perception walks straight past the secret door', () => {
    // GIVEN — passive Perception 10 + 0 = 10 against DC 25
    const secret: EncounterObject = {
      id: 'obj-secret2', kind: 'custom', label: 'Secret Door', cells: [{ x: 4, y: 8 }],
      hidden: true, perceptionDc: 25,
    };
    const r = delve({ objects: [secret], heroPos: { x: 2, y: 8, elev: 0 }, heroOver: { perception: 0, skills: { Perception: 0 } } });
    // WHEN
    const events = r.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 8), cell(3, 8)) });
    // THEN
    noEv(events, 'SecretFound');
    assert.equal(r.state.objects['obj-secret2'].hidden, true);
  });
});
