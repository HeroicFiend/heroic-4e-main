/**
 * hostLoop — the pure pieces the live delve host and the sim share:
 * what to do next, the between-rooms policy, follower pathing.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { arenaSetup, buildSyntheticDelve } from '../../src/proving/sim.ts';
import {
  delveComplete, delveWon, followerExploreCommand, nextHostStep, partyHeroes, restSurgeCommand, roomClearedCommands, shouldRest,
} from '../../src/proving/hostLoop.js';
import { companionSetup } from '../../src/proving/companions.js';

function seatedArena(seed = 3): EncounterState {
  const party = heroParty(3, ['defender', 'striker'], [{ x: 3, y: 4, elev: 0 }, { x: 3, y: 6, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  party[1].controller = 'player:u2';
  const mobs = [quickMonsterSetup(3, 'brute', 'standard', { id: 'mob-1', pos: { x: 12, y: 5, elev: 0 } })];
  let state = createEncounter(arenaSetup(seed, party, mobs));
  state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(seed)).state;
  return state;
}

describe('hostLoop — nextHostStep', () => {
  it('reports the seat whose turn it is, and the brain for monsters', () => {
    let state = seatedArena();
    const rng = seededRng(9);
    const seen = new Set<string>();
    for (let i = 0; i < 6 && state.phase === 'combat'; i++) {
      const step = nextHostStep(state);
      seen.add(step.kind);
      if (step.kind === 'seatTurn') {
        assert.ok(step.controller === 'host' || step.controller === 'player:u2');
        state = execute(state, { type: 'EndTurn', actorId: step.actorId }, rng).state;
      } else if (step.kind === 'brainTurn') {
        assert.equal(state.combatants[step.actorId].controller, 'brain');
        state = execute(state, { type: 'EndTurn', actorId: step.actorId }, rng).state;
      } else break;
    }
    assert.ok(seen.has('seatTurn'));
    assert.ok(seen.has('brainTurn'));
  });

  it('ends the turn of a seat that cannot act', () => {
    const state = seatedArena();
    const id = state.order[state.turnIndex];
    const c = state.combatants[id];
    c.controller = 'player:u9';
    c.conditions.push({ id: 'fx-test', kind: 'stunned', sourceId: null, duration: { kind: 'saveEnds' } });
    const step = nextHostStep(state);
    assert.equal(step.kind, 'autoEndTurn');
  });

  it('waits on a seat decision but answers a brain decision first', () => {
    const state = seatedArena();
    const hero = partyHeroes(state)[0];
    state.pendingDecisions.push({ id: 'dc-1', kind: 'opportunityAttack', forId: hero.id, againstId: 'mob-1', provokedBy: 'move', defaultChoice: 'take' });
    assert.equal(nextHostStep(state).kind, 'seatDecision');
    state.pendingDecisions.unshift({ id: 'dc-2', kind: 'opportunityAttack', forId: 'mob-1', againstId: hero.id, provokedBy: 'move', defaultChoice: 'take' });
    const step = nextHostStep(state);
    assert.equal(step.kind, 'brainDecision');
    if (step.kind === 'brainDecision') assert.equal(step.decision.id, 'dc-2');
  });
});

describe('hostLoop — delve policy', () => {
  it('hands potions at potion rooms, the milestone after room 2, first aid to the dying', () => {
    const delve = buildSyntheticDelve({ seed: 5, level: 3, partySize: 2, tier: 'veteran', party: (pos) => heroParty(3, ['defender', 'leader'], pos, { idPrefix: 'hero' }) });
    let state = createEncounter(delve.setup);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
    const heroes = partyHeroes(state);
    state.combatants[heroes[1].id].hp = 0;
    state.combatants[heroes[1].id].status.dying = true;
    const cmds = roomClearedCommands(state, { ...delve.policy, potionRooms: [2] }, 2);
    assert.equal(cmds.filter(c => c.type === 'GrantItem').length, 2);
    assert.equal(cmds.filter(c => c.type === 'Milestone').length, 1);
    assert.equal(cmds.filter(c => c.type === 'ApplyEffect').length, 1);
    const none = roomClearedCommands(state, { ...delve.policy, potionRooms: [] }, 1);
    assert.equal(none.filter(c => c.type === 'GrantItem').length, 0);
    assert.equal(none.filter(c => c.type === 'Milestone').length, 0);
  });

  it('rests before the finale and spends surges one at a time to 80%', () => {
    const delve = buildSyntheticDelve({ seed: 6, level: 3, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(3, ['striker'], pos, { idPrefix: 'hero' }) });
    let state = createEncounter(delve.setup);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
    const hero = partyHeroes(state)[0];
    assert.equal(shouldRest(state, delve.policy, 2, 1), true, 'one room left = rest');
    assert.equal(shouldRest(state, delve.policy, 3, 1), false, 'nothing left to rest for');
    state.combatants[hero.id].hp = 1;
    const rng = seededRng(2);
    let spends = 0;
    for (let i = 0; i < 10; i++) {
      const cmd = restSurgeCommand(state, hero.id);
      if (!cmd) break;
      state = execute(state, cmd, rng).state;
      spends++;
    }
    assert.ok(spends >= 1 && spends <= 6);
    assert.ok(state.combatants[hero.id].hp >= Math.floor(state.combatants[hero.id].maxHp * 0.8));
  });
});

describe('hostLoop — followers and companions', () => {
  it('a companion walks toward the leader with an Explore the engine accepts', () => {
    const delve = buildSyntheticDelve({ seed: 7, level: 2, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(2, ['striker'], pos, { idPrefix: 'hero' }) });
    const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 2, y: 4, elev: 0 } });
    assert.ok(comp);
    assert.equal(comp!.side, 'party');
    assert.equal(comp!.controller, 'brain');
    assert.equal(comp!.role, 'defender');
    let state = createEncounter({ ...delve.setup, combatants: [...delve.setup.combatants, comp!] });
    const rng = seededRng(3);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    const hero = partyHeroes(state).find(h => h.kind === 'pc')!;
    // Walk the hero east a few squares; the companion should follow.
    state = execute(state, { type: 'Explore', actorId: hero.id, path: [{ x: hero.pos.x + 1, y: hero.pos.y }, { x: hero.pos.x + 2, y: hero.pos.y }, { x: hero.pos.x + 3, y: hero.pos.y }, { x: hero.pos.x + 4, y: hero.pos.y }] }, rng).state;
    const f = followerExploreCommand(state, hero.id, 'comp-1');
    assert.ok(f, 'the companion gets a follow command');
    const res = execute(state, f!.command, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    const after = res.state.combatants['comp-1'];
    assert.ok(Math.max(Math.abs(after.pos.x - hero.pos.x - 4), Math.abs(after.pos.y - hero.pos.y)) <= 2);
    assert.equal(followerExploreCommand(res.state, hero.id, 'comp-1'), null, 'close enough now');
  });
});

describe('SB1 — the delve is complete when every combat room is cleared (wsLcj0LuopttBtAfFUMz, 71huIGQTTPdPRCtnWkIi)', () => {
  const policy = { tier: 'adventurer', rooms: ['room-1', 'room-2', 'room-3'], restsRemaining: 3, potionRooms: [] } as const;
  const withCleared = (rooms: string[]): EncounterState => ({ history: { thisEncounter: { roomsCleared: rooms } } } as unknown as EncounterState);
  it('the finale cleared with room 2 still standing is not a victory', () => {
    assert.equal(delveComplete(withCleared(['room-1', 'room-3']), policy), false);
  });
  it('every room cleared, in any order, is', () => {
    assert.equal(delveComplete(withCleared(['room-1', 'room-3', 'room-2']), policy), true);
    assert.equal(delveComplete(withCleared(['room-3', 'room-2', 'room-1', 'side']), policy), true);
  });
  it('a policy with no rooms is never complete', () => {
    assert.equal(delveComplete(withCleared([]), { ...policy, rooms: [] }), false);
  });
});

describe('Nov 3 decision — the delve is WON when the finale falls; a partial clear scores its rooms (71huIGQTTPdPRCtnWkIi)', () => {
  const policy = { tier: 'adventurer', rooms: ['room-1', 'room-2', 'room-3'], restsRemaining: 3, potionRooms: [] } as const;
  const withCleared = (rooms: string[]): EncounterState => ({ history: { thisEncounter: { roomsCleared: rooms } } } as unknown as EncounterState);
  it('the finale cleared with room 2 standing is a victory (and not a full clear)', () => {
    assert.equal(delveWon(withCleared(['room-1', 'side', 'room-3']), policy), true);
    assert.equal(delveComplete(withCleared(['room-1', 'side', 'room-3']), policy), false);
  });
  it('every room cleared is both', () => {
    assert.equal(delveWon(withCleared(['room-1', 'room-2', 'room-3']), policy), true);
  });
  it('rooms 1 and 2 without the finale are not', () => {
    assert.equal(delveWon(withCleared(['room-1', 'room-2', 'side']), policy), false);
    assert.equal(delveWon(withCleared([]), { ...policy, rooms: [] }), false);
  });
});
