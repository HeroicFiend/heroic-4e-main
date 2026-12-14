/**
 * 0.8.348 (lane G-GEN) — rooms cleared, honestly (a user's run, ticket 71huIGQTTPdPRCtnWkIi:
 * "the engine said 3 rooms cleared when room 2's garrison never fought"), and the partial-clear victory (the maintainer's
 * decision 4, Nov 3: a run that reaches the finale with a main room untouched is a victory; the board scores the rooms
 * actually cleared).
 *
 * The engine always credited a room only when its garrison fell (`uncreditedClearedRooms`); the "3" came from the
 * client's run result, which reported every room for any victory. O-OPS landed the honest count and `delveWon` on main
 * (merged into this lane); this file pins the ENGINE half — what the record holds when room 2 is never fought — and
 * the client's reading of it.
 */

/** The count computeResult reports (useDelveRun): the policy rooms the engine credited. */
const delveRoomsCleared = (state: EncounterState, policy: Pick<DelvePolicy, 'rooms'>): number =>
  policy.rooms.filter(r => state.history.thisEncounter.roomsCleared.includes(r)).length;
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { buildSyntheticDelve } from '../../src/proving/sim.ts';
import { delveComplete, delveWon, type DelvePolicy } from '../../src/proving/hostLoop.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const policy = { tier: 'adventurer', rooms: ['room-1', 'room-2', 'room-3'], restsRemaining: 3, potionRooms: [] } as const;
const withCleared = (rooms: string[]): EncounterState => ({ history: { thisEncounter: { roomsCleared: rooms } } } as unknown as EncounterState);

describe('delveRoomsCleared / delveWon — the pure rule', () => {
  it('counts only the policy rooms the engine credited (a side chamber is not a main room)', () => {
    assert.equal(delveRoomsCleared(withCleared([]), policy), 0);
    assert.equal(delveRoomsCleared(withCleared(['room-1', 'side', 'room-3']), policy), 2);
    assert.equal(delveRoomsCleared(withCleared(['room-3', 'room-2', 'room-1']), policy), 3);
  });
  it('the finale cleared with room 2 untouched is a WON delve with 2 rooms — not a complete one', () => {
    const s = withCleared(['room-1', 'room-3']);
    assert.equal(delveWon(s, policy), true);
    assert.equal(delveComplete(s, policy), false, 'delveComplete keeps meaning "every room"');
    assert.equal(delveRoomsCleared(s, policy), 2);
  });
  it('rooms 1 and 2 without the finale are not a win; every room is', () => {
    assert.equal(delveWon(withCleared(['room-1', 'room-2']), policy), false);
    assert.equal(delveWon(withCleared(['room-2', 'room-1', 'room-3']), policy), true);
    assert.equal(delveWon(withCleared([]), { ...policy, rooms: [] }), false, 'a policy with no rooms is never won');
  });
});

describe('the engine credits a room only when its garrison falls', () => {
  it('rooms 1 and 3 felled, room 2 never fought: the record holds two rooms, and the delve is won', () => {
    const delve = buildSyntheticDelve({ seed: 11, level: 3, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(3, ['striker'], pos, { idPrefix: 'hero' }) });
    let state = createEncounter(delve.setup);
    const rng = seededRng(4);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    assert.equal(state.phase, 'exploration');
    for (const roomId of ['room-1', 'room-3']) {
      const room = state.battlefield.rooms.find(r => r.id === roomId)!;
      assert.ok(room.members.length > 0, `${roomId} has a garrison`);
      for (const id of room.members) {
        const res = execute(state, { type: 'SetHp', actorId: 'host', targetId: id, hp: -50 }, rng);
        assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
        state = res.state;
      }
    }
    const cleared = state.history.thisEncounter.roomsCleared;
    assert.ok(cleared.includes('room-1') && cleared.includes('room-3'), `credited: ${cleared.join(',')}`);
    assert.equal(cleared.includes('room-2'), false, 'room 2 stood: never credited');
    assert.equal(delveRoomsCleared(state, delve.policy), 2);
    assert.equal(delveWon(state, delve.policy), true);
    assert.equal(delveComplete(state, delve.policy), false);
  });
});

describe('the client reports the engine count (source anchors on useDelveRun)', () => {
  const run = readFileSync(fileURLToPath(new URL('../../../client/src/composables/useDelveRun.ts', import.meta.url)), 'utf8');
  it('computeResult counts the policy rooms the engine credited, never "every room" for a victory', () => {
    assert.match(run, /const clearedIds = pol\?\.rooms\.filter\(r => clearedSet\.has\(r\)\) \?\? \[\];/);
    assert.match(run, /const roomsClearedN = clearedIds\.length;/);
    assert.doesNotMatch(run, /complete \? \(pol\?\.rooms\.length \?\? 3\)/, 'the old "a victory cleared every room" count is gone');
  });
  it('the victory is delveWon', () => {
    assert.match(run, /if \(delveWon\(state, pol\)\) \{/);
  });
});
