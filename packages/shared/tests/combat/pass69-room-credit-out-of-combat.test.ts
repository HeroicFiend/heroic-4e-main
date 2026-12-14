/**
 * pass69 review (hardening): a room whose garrison dies OUTSIDE combat is still a room the party cleared.
 *
 * `checkEncounterEnd` only reaches its room-credit block while the phase is `combat` or `surprise`, so a
 * garrison killed during exploration — a host `SetHp`, a hazard tick, an attack on an object, a developer
 * kill — was never credited. Seen live in a test campaign tonight: rooms 4 and 8 dead at hp -50 with
 * `alerted` false, `roomsCleared` stuck at 1, the finale's ward never lifted, and the door reading "not
 * every room is clear". The delve soft-locks with no way forward.
 *
 * `creditClearedRoomsOutOfCombat` sweeps after every command while exploring. It credits the room, emits its
 * `RoomCleared`, and lifts the wards that finishes — and deliberately nothing else: no `EncounterCleared`,
 * no `endOfEncounterCleanup`, no phase change. Those belong to a fight ending, and no fight happened.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/pass69-room-credit-out-of-combat.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, noEv, pc, runner, type Runner } from './harness.js';
import { replayEvents } from '../../src/combat/replay.js';
import { createEncounter, type EncounterSetup } from '../../src/combat/setup.js';
import type { Battlefield } from '../../src/combat/types.js';

/** Two garrisoned rooms and a finale door warded until both are clear. */
function delveBoard(): Battlefield {
  const bf = arena(24, 14);
  bf.rooms = [
    { id: 'room-4', cells: [], members: ['g4a', 'g4b'], status: 'quiet' },
    { id: 'room-8', cells: [], members: ['g8a', 'g8b'], status: 'quiet' },
    { id: 'room-finale', cells: [], members: ['boss'], status: 'quiet' },
  ] as Battlefield['rooms'];
  bf.doors = [
    { id: 'door-finale', cells: [{ x: 12, y: 7 }], state: 'closed', warded: { untilCleared: ['room-4', 'room-8'] } },
  ] as Battlefield['doors'];
  return bf;
}

function board(): Runner {
  const r = runner(encounter({
    battlefield: delveBoard(),
    combatants: [
      pc('hero', { controller: 'host', pos: { x: 2, y: 2, elev: 0 } }),
      monster('g4a', { roomId: 'room-4', alerted: false, xp: 25, pos: { x: 6, y: 3, elev: 0 } }),
      monster('g4b', { roomId: 'room-4', alerted: false, xp: 25, pos: { x: 7, y: 3, elev: 0 } }),
      monster('g8a', { roomId: 'room-8', alerted: false, xp: 50, pos: { x: 6, y: 10, elev: 0 } }),
      monster('g8b', { roomId: 'room-8', alerted: false, xp: 50, pos: { x: 7, y: 10, elev: 0 } }),
      monster('boss', { roomId: 'room-finale', alerted: false, xp: 200, pos: { x: 20, y: 7, elev: 0 } }),
    ],
    options: { exploration: true, autoPlayerReactions: true },
  }));
  r.start();
  assert.equal(r.state.phase, 'exploration', 'the delve starts out of combat');
  return r;
}

const kill = (r: Runner, id: string) => r.do({ type: 'SetHp', actorId: 'host', targetId: id, hp: -50 });
const credited = (r: Runner): string[] => [...r.state.history.thisEncounter.roomsCleared];
const ward = (r: Runner) => r.state.battlefield.doors.find(d => d.id === 'door-finale')?.warded ?? null;

describe('pass69 review — a garrison that dies outside combat still credits its room', () => {
  it('the room is credited the moment its last enemy dies, with its own xp', () => {
    const r = board();
    assert.deepEqual(credited(r), [], 'nothing is credited yet');

    const first = kill(r, 'g4a');
    assert.deepEqual(credited(r), [], 'one of the pair down is not a cleared room');
    assert.equal(evs(first, 'RoomCleared').length, 0);

    const second = kill(r, 'g4b');
    assert.deepEqual(credited(r), ['room-4']);
    const rc = evs(second, 'RoomCleared');
    assert.equal(rc.length, 1);
    assert.equal(rc[0].roomId, 'room-4');
    assert.equal(rc[0].xp, 50, 'the room\'s own xp, 25 + 25');
    assert.deepEqual([...rc[0].combatantIds].sort(), ['g4a', 'g4b']);
    assert.equal(r.state.battlefield.rooms.find(x => x.id === 'room-4')?.status, 'cleared');
  });

  it('the finale\'s ward lifts once BOTH rooms are done, and not before', () => {
    const r = board();
    kill(r, 'g4a');
    const afterRoom4 = kill(r, 'g4b');
    assert.ok(ward(r), 'one room down is not both');
    assert.equal(evs(afterRoom4, 'DoorWardLifted').length, 0);

    kill(r, 'g8a');
    const afterRoom8 = kill(r, 'g8b');
    assert.deepEqual(credited(r).sort(), ['room-4', 'room-8']);
    const lifted = evs(afterRoom8, 'DoorWardLifted');
    assert.equal(lifted.length, 1, 'the ward lifts, so the delve can go on');
    assert.equal(lifted[0].doorId, 'door-finale');
    assert.deepEqual([...lifted[0].rooms].sort(), ['room-4', 'room-8']);
    assert.equal(ward(r), null);
  });

  it('a room with a living garrison is untouched, and the finale still stands', () => {
    const r = board();
    kill(r, 'g4a'); kill(r, 'g4b');
    kill(r, 'g8a'); kill(r, 'g8b');
    assert.deepEqual(credited(r).sort(), ['room-4', 'room-8'], 'the finale is NOT credited');
    assert.equal(r.state.battlefield.rooms.find(x => x.id === 'room-finale')?.status, 'quiet');
    assert.equal(r.at('boss').status.dead, false);
  });

  it('it credits the room and nothing else: no EncounterCleared, no phase change, the delve goes on', () => {
    const r = board();
    kill(r, 'g4a');
    const events = kill(r, 'g4b');
    noEv(events, 'EncounterCleared');
    noEv(events, 'EncounterEnded');
    noEv(events, 'PhaseChanged');
    assert.equal(r.state.phase, 'exploration');
    assert.equal(r.state.outcome, null);
  });

  it('the last room falling out of combat does not end the delve by itself', () => {
    // Every enemy on the board dead while exploring: the rooms are credited, and the run is still the
    // host's to end. A fight ending is what ends an encounter, and no fight happened.
    const r = board();
    for (const id of ['g4a', 'g4b', 'g8a', 'g8b', 'boss']) kill(r, id);
    assert.deepEqual(credited(r).sort(), ['room-4', 'room-8', 'room-finale']);
    assert.equal(r.state.phase, 'exploration');
    assert.equal(r.state.outcome, null);
  });

  it('the credit replays: the same command list lands on the same state', () => {
    const setup: EncounterSetup = {
      seed: 42,
      battlefield: delveBoard(),
      options: { mode: 'delve', exploration: true, autoPlayerReactions: true, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false } },
      combatants: [
        pc('hero', { controller: 'host', pos: { x: 2, y: 2, elev: 0 } }),
        monster('g4a', { roomId: 'room-4', alerted: false, xp: 25, pos: { x: 6, y: 3, elev: 0 } }),
        monster('g4b', { roomId: 'room-4', alerted: false, xp: 25, pos: { x: 7, y: 3, elev: 0 } }),
        monster('g8a', { roomId: 'room-8', alerted: false, xp: 50, pos: { x: 6, y: 10, elev: 0 } }),
        monster('g8b', { roomId: 'room-8', alerted: false, xp: 50, pos: { x: 7, y: 10, elev: 0 } }),
        monster('boss', { roomId: 'room-finale', alerted: false, xp: 200, pos: { x: 20, y: 7, elev: 0 } }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    for (const id of ['g4a', 'g4b', 'g8a', 'g8b']) kill(r, id);
    const replay = replayEvents(structuredClone(setup), r.log, r.state.rngLog);
    assert.deepEqual(replay.state, r.state);
  });
});
