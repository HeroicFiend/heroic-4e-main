import assert from 'node:assert/strict';
import test from 'node:test';
import { createEncounter } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { Command, EncounterSetup } from '../../src/combat/types.js';
import { arena, monster, pc, runner } from './harness.js';

type Family = 'ranger-beast' | 'sentinel-animal';

function scene(family: Family, opts: { labels?: boolean; large?: boolean; ownerX?: number; wall?: boolean } = {}) {
  const setup: EncounterSetup = {
    seed: 57,
    battlefield: arena(40, 16, opts.wall ? { blocked: Array.from({ length: 14 }, (_, i) => `12,${i + 1}`) } : {}),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true },
    combatants: [
      pc('owner', { initiativeBonus: 100, pos: { x: opts.ownerX ?? 6, y: 4, elev: 0 }, roomId: opts.labels ? 'owner-room' : null, speed: 3 }),
      monster('pet', {
        side: 'party', controller: 'host', ownerId: 'owner',
        companion: { kind: family === 'ranger-beast' ? 'beast' : 'animal', acts: 'ownersTurn', sharedMovement: family },
        pos: { x: 3, y: 4, elev: 0 }, roomId: opts.labels ? 'pet-room' : null,
        size: opts.large ? 'large' : 'medium', speed: 3, powers: [],
      }),
      monster('foe', { initiativeBonus: -50, pos: { x: 35, y: 12, elev: 0 }, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function step(s: ReturnType<typeof scene>, actorId: string): Command {
  const c = s.r.at(actorId);
  return { type: 'Move', actorId, mode: 'walk', path: [{ x: c.pos.x, y: c.pos.y + 1 }] };
}

function replay(s: ReturnType<typeof scene>) {
  const result = replayEvents(structuredClone(s.setup), JSON.parse(JSON.stringify(s.r.log)), JSON.parse(JSON.stringify(s.r.state.rngLog)));
  assert.deepEqual(result.state, s.r.state);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.rolls.used, result.rolls.recorded);
}

function rejectUnchanged(s: ReturnType<typeof scene>, cmd = step(s, 'pet')) {
  const input = s.r.state;
  const before = structuredClone(input);
  for (let i = 0; i < 2; i++) {
    const proposed = s.r.check(cmd);
    assert.equal(proposed.legal, false);
    assert.match(proposed.reasons.join(' '), /commandability/);
    assert.deepEqual(s.r.state, before);
  }
  const rejected = s.r.tryDo(cmd);
  assert.equal(rejected.legality.legal, false);
  assert.deepEqual(input, before, 'execution must leave its original input immutable');
  assert.deepEqual(s.r.state.combatants, before.combatants);
  assert.deepEqual(s.r.state.pendingDecisions, before.pendingDecisions);
  assert.deepEqual(s.r.state.suspended, before.suspended);
  assert.deepEqual(s.r.state.rngLog, before.rngLog);
  assert.equal(rejected.events.some(e => e.body.type === 'ActionSpent'), false);
}

test('Ranger positive sight across different room labels shares one move and replays exactly', () => {
  const s = scene('ranger-beast', { labels: true });
  assert.notEqual(s.r.at('owner').roomId, s.r.at('pet').roomId);
  assert.equal(s.r.check(step(s, 'pet')).legal, true);
  s.r.do(step(s, 'owner'));
  assert.deepEqual(s.r.at('owner').actions.sharedMoves, [{ eligible: ['owner', 'pet'], used: ['owner'] }]);
  s.r.do(step(s, 'pet'));
  assert.deepEqual(s.r.at('owner').actions.sharedMoves?.[0].used, ['owner', 'pet']);
  assert.equal(s.r.at('owner').actions.move, 0);
  assert.equal(s.r.at('owner').actions.standard, 1);
  assert.equal(s.r.at('pet').pos.y, 5);
  replay(s);
});

test('Large Sentinel at occupied-square range 20 shares movement through a wall and differing labels', () => {
  const s = scene('sentinel-animal', { large: true, ownerX: 24, labels: true, wall: true });
  assert.equal(s.r.at('owner').pos.x - s.r.at('pet').pos.x, 21);
  assert.equal(s.r.at('pet').sizeCells, 2);
  s.r.do(step(s, 'pet'));
  s.r.do(step(s, 'owner'));
  assert.equal(s.r.at('owner').actions.move, 0);
  assert.equal(s.r.at('owner').actions.standard, 1);
  assert.deepEqual(s.r.at('owner').actions.sharedMoves, [{ eligible: ['owner', 'pet'], used: ['pet', 'owner'] }]);
  replay(s);
});

test('Sentinel at occupied-square distance21 moves independently without owner payment', () => {
  // Pass58 HOFK source: beyond telepathy range grants one independent normal action.
  const s = scene('sentinel-animal', { large: true, ownerX: 25, wall: true });
  const owner = structuredClone(s.r.at('owner').actions);
  s.r.do(step(s, 'pet'));
  assert.deepEqual(s.r.at('owner').actions, owner);
  assert.equal(s.r.at('pet').actions.standard, 0);
  replay(s);
});

for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
  test(family + ' spent owner reaction allowance does not block normal shared movement on owner turn', () => {
    const s = scene(family);
    assert.equal(s.r.turn(), 'owner');
    s.r.at('owner').actions.immediateUsedRound = s.r.state.round;
    s.r.at('owner').actions.oaUsedThisTurnAgainst = ['owner', 'foe'];
    const reactions = structuredClone(s.r.at('owner').actions);
    s.r.do(step(s, 'pet'));
    s.r.do(step(s, 'owner'));
    assert.equal(s.r.at('owner').actions.move, 0);
    assert.equal(s.r.at('owner').actions.standard, 1);
    assert.equal(s.r.at('owner').actions.sharedMoves?.length, 1);
    assert.equal(s.r.at('owner').actions.immediateUsedRound, reactions.immediateUsedRound);
    assert.deepEqual(s.r.at('owner').actions.oaUsedThisTurnAgainst, reactions.oaUsedThisTurnAgainst);
  });
}

test('Ranger blocked sight with unknown hearing refuses without draft, debit, or RNG changes', () => {
  const s = scene('ranger-beast', { ownerX: 15, wall: true });
  rejectUnchanged(s);
});

test('stale unknown Ranger communication cannot consume an existing shared credit', () => {
  const s = scene('ranger-beast');
  s.r.do(step(s, 'owner'));
  assert.deepEqual(s.r.at('owner').actions.sharedMoves?.[0].used, ['owner']);
  s.r.at('pet').conditions.push({ id: 'blind', kind: 'blinded', sourceId: null, duration: { kind: 'permanent' } });
  rejectUnchanged(s);
});

test('owner incapacity permits source independent movement without shared credit or owner payment', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    for (const kind of ['stunned', 'unconscious'] as const) {
      const s = scene(family);
      // Pass58 MP/HOFK: incapacitated owner makes the companion independent.
      s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'owner', effect: { kind: 'condition', condition: kind, duration: 'encounter' } });
      const owner = structuredClone(s.r.at('owner').actions);
      s.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x: 4, y: 4 }] });
      assert.deepEqual(s.r.at('owner').actions, owner);
      assert.equal(family === 'ranger-beast' ? s.r.at('pet').actions.move : s.r.at('pet').actions.standard, 0);
      replay(s);
    }
  }
});

test('unmarked owned creatures do not acquire source shared-movement eligibility from name or kind', () => {
  const s = scene('ranger-beast');
  delete s.r.at('pet').companion!.sharedMovement;
  s.r.at('pet').name = 'Ranger Beast Companion';
  s.r.do(step(s, 'owner'));
  assert.equal(s.r.at('owner').actions.sharedMoves, undefined);
  s.r.do(step(s, 'pet'));
  assert.equal(s.r.at('owner').actions.standard, 0);
  assert.equal(s.r.at('owner').actions.sharedMoves, undefined);
});
