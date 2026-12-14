/**
 * Rules battery — 0.8.351 (V-TABLE-B, owed item 22, plan decision 26): a campaign table's floors.
 *
 * The engine fights on one floor at a time. A creature on another floor is seated AWAY (in the roster, off the board);
 * `SetAway` takes one creature off the fight's floor or brings it on, `SwitchFloor` moves the fight to another floor
 * with the creatures standing there. Contract: ENGINE-SEMANTICS.md "0.8.351 — V-TABLE-B".
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/engine.js';
import { replay, commandsFrom } from '../../src/combat/replay.js';
import { redactEventForSide } from '../../src/combat/redact.js';
import { view } from '../../src/combat/view.js';
import { isTargetable } from '../../src/combat/conditions.js';
import type { Battlefield, Command, EncounterSetup } from '../../src/combat/types.js';

const OPTIONS = {
  mode: 'table' as const, autoPlayerReactions: false, knockOutPolicy: 'ask' as const, exploration: false,
  autoWipe: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, reactionWindowMs: 0,
};

/** Floor 0: the hero (u1) and an orc. Floor 1 (away): a goblin and the second hero (u2). */
function floorsSetup(): EncounterSetup {
  return {
    seed: 7,
    battlefield: { ...encounter({ combatants: [] }).battlefield, floor: 0 },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', speed: 6 }),
      pc('hero2', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 8, controller: 'player:u2', speed: 6, away: 1 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
      monster('gob', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 4, controller: 'host', away: 1 }),
    ],
    objects: [],
    options: OPTIONS,
  };
}

function table(): Runner {
  const r = runner(createEncounter(floorsSetup()));
  r.start();
  return r;
}

/** Floor 1's battlefield: an open 10×10 with one blocked square. */
function floorOne(): Battlefield {
  return { ...encounter({ combatants: [] }).battlefield, blocked: ['8,8'], floor: 1 };
}

const setAway = (targetId: string, away: number | null, pos?: { x: number; y: number }): Command =>
  ({ type: 'SetAway', actorId: 'host', targetId, away, ...(pos ? { pos: { ...pos, elev: 0 } } : {}) } as Command);

describe('0.8.351 seated away: off the board, in the roster', () => {
  it('a creature on another floor is not on the board, takes no turn, and is not in the party view', () => {
    const r = table();
    assert.equal(r.at('gob').status.away, 1);
    assert.equal(isTargetable(r.at('gob')), false);
    assert.ok(!r.state.order.includes('gob'), 'no initiative until it arrives');
    assert.ok(!r.state.order.includes('hero2'));
    const v = view(r.state, 'party');
    assert.ok(!v.combatants.some(c => c.id === 'gob'), 'the view leaves it out');
    assert.ok(!(v.unseenIds ?? []).includes('gob'), 'and does not count it as an unseen creature of this floor');
  });

  it('the fight does not end while the only foes left are on another floor', () => {
    const r = table();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 0 });
    assert.notEqual(r.state.phase, 'ended', 'the goblin upstairs keeps it open');
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'gob', hp: 0 });
    assert.equal(r.state.phase, 'ended');
  });

  it('a seat cannot issue SetAway or SwitchFloor', () => {
    const r = table();
    const res = r.tryDo({ type: 'SetAway', actorId: 'hero', targetId: 'hero', away: 1 } as unknown as Command);
    assert.equal(res.legality.legal, false);
    const res2 = r.tryDo({ type: 'SwitchFloor', actorId: 'hero', floor: 1, battlefield: floorOne(), arrive: [], away: [] } as unknown as Command);
    assert.equal(res2.legality.legal, false);
  });
});

describe('0.8.351 SetAway: one creature reaches the fight\'s floor, or leaves it', () => {
  it('the goblin arrives at its square and rolls initiative into the running order', () => {
    const r = table();
    r.d20(12);
    r.do(setAway('gob', null, { x: 4, y: 2 }));
    const g = r.at('gob');
    assert.equal(g.status.away, null);
    assert.equal(g.status.removed, false);
    assert.deepEqual([g.pos.x, g.pos.y], [4, 2]);
    assert.ok(r.state.order.includes('gob'));
    assert.equal(isTargetable(g), true);
    assert.ok(view(r.state, 'party').combatants.some(c => c.id === 'gob'));
  });

  it('refuses an arrival with no square, a creature already here, and the fight\'s own floor as "away"', () => {
    const r = table();
    assert.equal(r.tryDo(setAway('gob', null)).legality.legal, false);
    assert.equal(r.tryDo(setAway('orc', null, { x: 1, y: 1 })).legality.legal, false);
    assert.equal(r.tryDo(setAway('orc', 0)).legality.legal, false);
  });

  it('a creature leaving on its own turn ends that turn; it keeps its hit points and conditions', () => {
    const r = table();
    r.untilTurn('orc');
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 5 });
    r.do(setAway('orc', 2));
    assert.equal(r.at('orc').status.away, 2);
    assert.notEqual(r.turn(), 'orc', 'its turn passed');
    assert.equal(r.at('orc').hp, 5);
    assert.notEqual(r.state.phase, 'ended', 'the orc is away, not gone, and the goblin is upstairs');
  });

  it('a grab ends when either creature leaves the floor', () => {
    const r = table();
    const orc = r.at('orc'); const hero = r.at('hero');
    orc.status.grabbing = ['hero'];
    hero.conditions.push({ id: 'g1', kind: 'grabbed', sourceId: 'orc', duration: { kind: 'untilEscape' }, data: {} } as never);
    r.do(setAway('orc', 1));
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'grabbed'), 'the hero is free');
  });
});

describe('0.8.351 SwitchFloor: the DM moves the fight to another floor', () => {
  it('the battlefield becomes that floor\'s, its creatures arrive, the others go away', () => {
    const r = table();
    r.d20(15); r.d20(9);
    r.do({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(),
      arrive: [{ id: 'gob', pos: { x: 6, y: 5, elev: 0 } }, { id: 'hero2', pos: { x: 5, y: 5, elev: 0 } }], away: ['hero', 'orc'] } as Command);
    assert.equal(r.state.battlefield.floor, 1);
    assert.deepEqual(r.state.battlefield.blocked, ['8,8']);
    assert.equal(r.at('hero').status.away, 0);
    assert.equal(r.at('orc').status.away, 0);
    assert.equal(r.at('gob').status.away, null);
    assert.equal(r.at('hero2').status.away, null);
    assert.ok(r.state.order.includes('gob') && r.state.order.includes('hero2'));
    assert.notEqual(r.state.phase, 'ended');
    const v = view(r.state, 'party');
    assert.deepEqual(v.combatants.map(c => c.id).sort(), ['gob', 'hero2']);
  });

  it('refuses the floor the fight is already on, an off-map square, and a creature both arriving and leaving', () => {
    const r = table();
    const bf0 = { ...floorOne(), floor: 0 };
    assert.equal(r.tryDo({ type: 'SwitchFloor', actorId: 'host', floor: 0, battlefield: bf0, arrive: [], away: [] } as Command).legality.legal, false);
    assert.equal(r.tryDo({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(), arrive: [{ id: 'gob', pos: { x: 40, y: 1, elev: 0 } }], away: [] } as Command).legality.legal, false);
    assert.equal(r.tryDo({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(), arrive: [{ id: 'gob', pos: { x: 1, y: 1, elev: 0 } }], away: ['gob'] } as Command).legality.legal, false);
  });

  it('the party feed names only creatures the party has seen', () => {
    const r = table();
    const events = r.do({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(),
      arrive: [{ id: 'gob', pos: { x: 6, y: 5, elev: 0 } }, { id: 'hero2', pos: { x: 5, y: 5, elev: 0 } }], away: ['orc', 'hero'] } as Command);
    r.at('gob').status.seenBy = ['enemy'];
    const switched = events.find(e => e.body.type === 'FloorSwitched')!;
    const red = redactEventForSide(r.state, switched, 'party');
    assert.ok(red && red.body.type === 'FloorSwitched');
    assert.ok(!(red.body as { arrived: string[] }).arrived.includes('gob'), 'an unseen arrival is withheld');
  });

  it('a table record with floor moves replays to the same state', () => {
    const setup = floorsSetup();
    const r = runner(createEncounter(setup));
    r.start();
    r.d20(11);
    r.do(setAway('gob', null, { x: 4, y: 3 }));
    r.endTurn();
    r.d20(13);
    r.do({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(),
      arrive: [{ id: 'hero2', pos: { x: 5, y: 5, elev: 0 } }, { id: 'gob', pos: { x: 6, y: 5, elev: 0 } }], away: ['hero', 'orc'] } as Command);
    r.do(setAway('orc', null, { x: 2, y: 6 }));
    const res = replay(setup, commandsFrom(r.log), r.state.rngLog);
    assert.deepEqual(res.rejected, []);
    assert.equal(res.state.version, r.state.version);
    assert.deepEqual(res.state.battlefield, r.state.battlefield);
    assert.deepEqual(res.state.combatants, r.state.combatants);
    assert.deepEqual(res.state.order, r.state.order);
  });
});

describe('0.8.351 the fight never runs with nobody on its floor', () => {
  it('SwitchFloor to a floor with none of the fight on it is refused (the fight stays where it is)', () => {
    const r = table();
    const res = r.tryDo({ type: 'SwitchFloor', actorId: 'host', floor: 2, battlefield: { ...floorOne(), floor: 2 }, arrive: [], away: ['hero', 'orc'] } as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons[0], /none of the party is on floor 2/);
  });
  it('a floor with only monsters on it is not where the fight goes (a brain-played floor would spin through rounds)', () => {
    const r = table();
    const res = r.tryDo({ type: 'SwitchFloor', actorId: 'host', floor: 1, battlefield: floorOne(), arrive: [{ id: 'gob', pos: { x: 6, y: 5, elev: 0 } }], away: ['hero', 'orc'] } as Command);
    assert.equal(res.legality.legal, false);
  });
  it('the last of the party on the floor cannot be sent away by itself', () => {
    const r = table();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 0 });
    const res = r.tryDo(setAway('hero', 1));
    assert.equal(res.legality.legal, false, 'the orc is dead: the hero is the last creature here');
    assert.match(res.legality.reasons[0], /last of the party on this floor/);
  });
});
