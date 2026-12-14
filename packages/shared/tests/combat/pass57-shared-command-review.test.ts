/**
 * Independent pass57 oracles, frozen before candidate review from pass49/pass52:
 * Ranger needs positive sight or hearing; hearing is unknown behind a wall.
 * Sentinel telepathy reaches 20 occupied-square distance, ignoring LOS/LOE.
 * One owner move action permits both to move; reaction budgets are separate.
 * Synthetic state changes below model exhaustion/invalidity, never printed rules.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { arena, pc, monster, runner, pathTo } from './harness.js';
import { createEncounter, replayEvents } from '../../src/combat/index.js';
import { companionOpportunityCommandPreview } from '../../src/combat/companions.js';
import { buildTerrain, combatantsSee, distanceBetween } from '../../src/combat/geometry.js';
import type { EncounterSetup } from '../../src/combat/types.js';

type Family = 'ranger-beast' | 'sentinel-animal';
function scene(family: Family = 'ranger-beast', opts: { labels?: boolean; wall?: boolean; large?: boolean; ownerX?: number } = {}) {
  const setup: EncounterSetup = {
    seed: 57, battlefield: arena(32, 12, { blocked: opts.wall ? Array.from({ length: 10 }, (_, i) => `12,${i + 1}`) : [] }),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
    combatants: [
      pc('owner', { initiativeBonus: 100, pos: { x: opts.ownerX ?? 6, y: 2, elev: 0 }, speed: 3, roomId: opts.labels ? 'owner-home' : null }),
      monster('pet', { side: 'party', controller: 'host', ownerId: 'owner',
        companion: { kind: family === 'ranger-beast' ? 'beast' : 'animal', acts: 'ownersTurn', sharedMovement: family },
        pos: { x: 2, y: 2, elev: 0 }, size: opts.large ? 'large' : 'medium', speed: 3, powers: [], roomId: opts.labels ? 'pet-home' : null }),
      monster('foe', { initiativeBonus: -100, pos: { x: 28, y: 8, elev: 0 }, powers: [], maxHp: 500 }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  assert.equal(r.turn(), 'owner');
  return { r, setup };
}
type Scene = ReturnType<typeof scene>;
function move(s: Scene, actorId: string, y: number) {
  const pos = s.r.at(actorId).pos;
  return s.r.do({ type: 'Move', actorId, mode: 'walk', path: pathTo(pos, { x: pos.x, y }) });
}
function assertOneMoveAndReplay(s: Scene) {
  const owner = s.r.at('owner');
  assert.equal(owner.actions.move, 0);
  assert.equal(owner.actions.standard, 1);
  assert.equal(owner.actions.sharedMoves?.length, 1);
  assert.deepEqual(owner.actions.sharedMoves?.[0].used, ['owner', 'pet']);
  assert.equal(s.r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'owner' && e.body.action === 'move').length, 1);
  const replay = replayEvents(s.setup, JSON.parse(JSON.stringify(s.r.log)), s.r.state.rngLog);
  assert.deepEqual(replay.rejected, []);
  assert.equal(replay.rolls.used, replay.rolls.recorded);
  assert.deepEqual(replay.state, s.r.state);
}
function stableState(s: Scene) {
  const state = structuredClone(s.r.state);
  state.version = state.lastCmd = state.lastSeq = 0;
  return state;
}
function assertRefusedWithoutMutation(s: Scene) {
  const pet = s.r.at('pet');
  const cmd = { type: 'Move' as const, actorId: 'pet', mode: 'walk' as const, path: [{ x: pet.pos.x, y: pet.pos.y + 1 }] };
  const before = structuredClone(s.r.state);
  assert.equal(s.r.check(cmd).legal, false);
  assert.equal(s.r.check(cmd).legal, false);
  assert.deepEqual(s.r.state, before, 'proposals are fully immutable');
  const semanticBefore = stableState(s);
  assert.equal(s.r.tryDo(cmd).legality.legal, false);
  assert.deepEqual(stableState(s), semanticBefore, 'rejection changes only command bookkeeping');
}

test('Ranger positive sight across room labels shares one owner move including continuation and replay', () => {
  const s = scene('ranger-beast', { labels: true });
  assert.notEqual(s.r.at('owner').roomId, s.r.at('pet').roomId);
  assert.equal(combatantsSee(buildTerrain(s.r.state.battlefield, []), s.r.at('pet'), s.r.at('owner')), true);
  move(s, 'owner', 3);
  move(s, 'pet', 3);
  move(s, 'pet', 4);
  assert.deepEqual(s.r.at('pet').pos, { x: 2, y: 4, elev: 0 });
  assertOneMoveAndReplay(s);
});

test('Sentinel Large occupied-square distance20 ignores wall and room labels; distance21 cannot share movement', () => {
  const s = scene('sentinel-animal', { labels: true, wall: true, large: true, ownerX: 23 });
  assert.equal(s.r.at('pet').sizeCells, 2);
  assert.equal(distanceBetween(s.r.at('owner'), s.r.at('pet')), 20);
  assert.equal(combatantsSee(buildTerrain(s.r.state.battlefield, []), s.r.at('pet'), s.r.at('owner')), false);
  move(s, 'owner', 3);
  move(s, 'pet', 3);
  assertOneMoveAndReplay(s);
  const outside = scene('sentinel-animal', { labels: true, wall: true, large: true, ownerX: 24 });
  assert.equal(distanceBetween(outside.r.at('owner'), outside.r.at('pet')), 21);
  // Pass58 HOFK: outside20 uses its own action, never a shared owner move.
  const ownerBefore = structuredClone(outside.r.at('owner').actions);
  move(outside, 'pet', 3);
  assert.deepEqual(outside.r.at('owner').actions, ownerBefore);
  assert.equal(outside.r.at('pet').actions.standard, 0);
});

test('exhausted owner reaction budget blocks the OA command but permits ordinary shared movement', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    const s = scene(family);
    const owner = s.r.at('owner');
    if (family === 'ranger-beast') owner.actions.immediateUsedRound = s.r.state.round;
    else owner.actions.oaUsedThisTurnAgainst.push('foe');
    const ownerTurn = s.r.state.turnIndex;
    s.r.state.turnIndex = s.r.state.order.indexOf('foe');
    const preview = companionOpportunityCommandPreview(s.r.state, s.r.at('pet'), s.r.at('foe'));
    assert.equal(preview?.mode, 'commanded');
    assert.ok(preview?.mode === 'commanded' && !preview.legal);
    assert.match(preview.reason ?? '', /already used/);
    s.r.state.turnIndex = ownerTurn;
    move(s, 'owner', 3);
    move(s, 'pet', 3);
    const after = s.r.at('owner');
    assert.equal(after.actions.move, 0);
    assert.equal(after.actions.standard, 1);
    assert.deepEqual(after.actions.sharedMoves?.[0].used, ['owner', 'pet']);
    assert.equal(after.actions.sharedMoves?.length, 1);
    assert.equal(s.r.log.filter(e => e.body.type === 'ActionSpent' && (e.body.action === 'immediate' || e.body.action === 'opportunity')).length, 0);
    assert.equal(after.actions.immediateUsedRound, family === 'ranger-beast' ? s.r.state.round : null);
    assert.deepEqual(after.actions.oaUsedThisTurnAgainst, family === 'sentinel-animal' ? ['foe'] : []);
  }
});

test('Ranger blocked owner sight with hearing unknown refuses movement without inventing independence', () => {
  const s = scene('ranger-beast', { wall: true, ownerX: 16 });
  const terrain = buildTerrain(s.r.state.battlefield, []);
  assert.equal(combatantsSee(terrain, s.r.at('pet'), s.r.at('owner')), false);
  assert.equal(s.r.at('pet').conditions.some(c => c.kind === 'blinded'), false);
  assertRefusedWithoutMutation(s);
});

test('invalid owners distinguish independent source movement from unavailable Sentinel commands', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    for (const invalid of ['removed', 'dead', 'stunned', 'missing'] as const) {
      const s = scene(family);
      if (invalid === 'missing') delete s.r.state.combatants.owner;
      else if (invalid === 'stunned') s.r.at('owner').conditions.push({ id: 'pass57-stunned', kind: 'stunned', sourceId: null, duration: { kind: 'permanent' } });
      else s.r.at('owner').status[invalid] = true;
      // Pass58: Ranger fallback and living incapacitated Sentinel are independent.
      if (family === 'sentinel-animal' && invalid !== 'stunned') {
        assertRefusedWithoutMutation(s);
      } else {
        const ownerBefore = structuredClone(s.r.state.combatants.owner?.actions);
        const pet = s.r.at('pet');
        const x = invalid === 'stunned' || invalid === 'dead' ? pet.pos.x + 1 : pet.pos.x;
        s.r.do({ type: 'Move', actorId: 'pet', mode: 'walk', path: [{ x, y: x === pet.pos.x ? pet.pos.y + 1 : pet.pos.y }] });
        assert.deepEqual(s.r.state.combatants.owner?.actions, ownerBefore);
        assert.equal(family === 'ranger-beast' ? s.r.at('pet').actions.move : s.r.at('pet').actions.standard, 0);
      }
    }
  }
});

test('a granted shared credit cannot bypass current Sentinel commandability after leaving range', () => {
  const s = scene('sentinel-animal');
  move(s, 'owner', 3);
  assert.ok(s.r.at('owner').actions.sharedMoves?.[0].eligible.includes('pet'));
  s.r.at('owner').pos = { x: 25, y: 3, elev: 0 };
  assert.ok(distanceBetween(s.r.at('owner'), s.r.at('pet')) > 20);
  const ownerBefore = structuredClone(s.r.at('owner').actions);
  move(s, 'pet', 3);
  assert.deepEqual(s.r.at('owner').actions, ownerBefore);
  assert.equal(s.r.at('pet').actions.standard, 0, 'Pass58 independent movement spends its own normal allowance');
  assert.deepEqual(s.r.at('owner').actions.sharedMoves?.[0].used, ['owner']);
});
