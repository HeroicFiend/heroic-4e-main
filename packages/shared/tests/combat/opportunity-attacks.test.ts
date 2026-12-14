/**
 * Rules battery — opportunity attacks: what provokes, who may take one,
 * how often, and how an OA interrupts the movement that provoked it.
 * Contract: ENGINE-SEMANTICS.md (Movement / Action economy) + RC p.246.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  before, cell, encounter, ev, evs, longbow, monster, noEv, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** Hero at (2,2), one orc adjacent at (3,2); the hero acts first. */
function adjacent(over: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...over }),
  ] }));
  r.start();
  return r;
}

describe('What provokes an opportunity attack (RC p.246)', () => {
  it('walking out of a square adjacent to an enemy provokes exactly one attack', () => {
    // GIVEN
    const r = adjacent();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(ev(events, 'OAProvoked').byId, 'orc');
    assert.equal(ev(events, 'OAProvoked').why, 'leavesAdjacent');
    assert.deepEqual(ev(events, 'Moved').provoked, ['orc']);
  });

  it('the opportunity attack resolves before the move completes', () => {
    // GIVEN
    const r = adjacent();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    before(events, 'OAProvoked', 'OATaken');
    before(events, 'OATaken', 'Moved');
  });

  it('the opportunity attack is the taker melee basic attack', () => {
    // GIVEN
    const r = adjacent();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    const declared = evs(events, 'AttackDeclared').find(a => a.attackerId === 'orc');
    assert.ok(declared, 'the orc declared an attack');
    assert.equal(declared.powerName, 'Slam');
    assert.equal(ev(events, 'OATaken').attackerId, 'orc');
  });

  it('shifting never provokes (RC p.203)', () => {
    // GIVEN
    const r = adjacent();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });

  it('forced movement never provokes (RC p.211)', () => {
    // GIVEN
    const r = adjacent();
    // WHEN — the host pushes the hero three squares away from the orc
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    noEv(events, 'OAProvoked');
    assert.equal(ev(events, 'ForcedMoved').targetId, 'hero');
  });

  it('teleporting never provokes (RC p.207)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(6, 5)], mode: 'teleport' });
    // THEN
    noEv(events, 'OAProvoked');
  });

  it('a ranged attack made while adjacent to an enemy provokes from it', () => {
    // GIVEN
    const bow = power({
      id: 'pw-bow', name: 'Longbow Shot', keywords: ['weapon'], basic: 'ranged',
      area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [bow], weapon: longbow }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('far', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bow', targetIds: ['far'] });
    // THEN
    const provoked = ev(events, 'OAProvoked');
    assert.equal(provoked.byId, 'orc');
    assert.equal(provoked.why, 'rangedAdjacent');
  });

  it('an area attack made while adjacent to an enemy provokes from it', () => {
    // GIVEN
    const blastPower = power({
      id: 'pw-fireball', name: 'Scorching Burst', keywords: ['implement', 'fire'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'creature' },
      attack: { vs: 'ref', bonus: 6, kind: 'area', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [blastPower] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('far', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3, 3, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fireball', origin: cell(8, 2) });
    // THEN
    assert.equal(ev(events, 'OAProvoked').why, 'areaAdjacent');
  });

  it('a close attack made while adjacent does not provoke', () => {
    // GIVEN
    const burst = power({
      id: 'pw-burst', name: 'Thunder Wave', keywords: ['implement', 'thunder'],
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 6, kind: 'close', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['thunder'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burst] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-burst' });
    // THEN
    noEv(events, 'OAProvoked');
  });

  it('a melee attack never provokes', () => {
    // GIVEN
    const r = adjacent();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    noEv(events, 'OAProvoked');
  });
});

describe('How often an opportunity attack may be taken (RC p.246)', () => {
  it('one enemy takes at most one opportunity attack per turn', () => {
    // GIVEN — the hero leaves, comes back and leaves again in one move
    const r = adjacent();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3), cell(2, 4), cell(2, 3), cell(2, 2)], mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(evs(events, 'OATaken').length, 1);
    assert.deepEqual(r.at('orc').actions.oaUsedThisTurnAgainst, ['hero']);
  });

  it('two adjacent enemies each get their own opportunity attack', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3, 3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'walk' });
    // THEN
    const provoked = evs(events, 'OAProvoked');
    assert.equal(provoked.length, 2);
    assert.deepEqual(provoked.map(p => p.byId).sort(), ['orcA', 'orcB']);
  });

  it('a dazed enemy cannot take opportunity attacks (RC p.229)', () => {
    // GIVEN
    const r = adjacent();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 5, elev: 0 });
  });

  it('a stunned enemy cannot take opportunity attacks (RC p.232)', () => {
    // GIVEN
    const r = adjacent();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
  });

  it('an enemy that cannot see the mover cannot take the opportunity attack', () => {
    // GIVEN
    const r = adjacent();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'invisible', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 5, elev: 0 });
  });

  it('a reach 2 enemy without Threatening Reach threatens only adjacent squares (RC p.246)', () => {
    // Session E: RC p.246 gives the trigger as "leaves a square adjacent to
    // you"; only Threatening Reach extends it to the creature's reach.
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, reach: 2 }),
    ] }));
    r.start();
    // WHEN — the hero is two squares away, inside the ogre's reach but not adjacent
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(1, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OAProvoked');
  });

  it('a reach 2 enemy with Threatening Reach provokes when the mover leaves any square within its reach', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, reach: 2, passives: { traits: ['threateningReach'] } }),
    ] }));
    r.start();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(1, 5)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(ev(events, 'OAProvoked').byId, 'ogre');
  });
});

describe('Opportunity attacks that interrupt the move', () => {
  it('an opportunity attack that drops the mover ends the move', () => {
    // GIVEN — the hero is on 4 HP and the orc's slam does 1d8+3
    const r = adjacent();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 4 });
    // WHEN
    r.d20(18); r.die(8, 5);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    const moved = ev(events, 'Moved');
    assert.equal(moved.interrupted, true);
    assert.equal(r.at('hero').status.dying, true);
    assert.notDeepEqual(r.at('hero').pos, { x: 2, y: 5, elev: 0 });
    assert.deepEqual(moved.to, r.at('hero').pos);
  });

  it('combat superiority stops the movement on an opportunity attack hit', () => {
    // GIVEN
    const r = adjacent({ passives: { features: ['combatSuperiority'] } });
    // WHEN
    r.d20(18); r.die(8, 2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    // CORRECTED (pass69 GAP-1, PHB p.290 "Opportunity Attacks — Moving"): the
    // trigger is leaving a square ADJACENT to an enemy, whatever square the
    // step lands in. The hero starts at (2,2) beside the orc at (3,2), so the
    // very first step (2,2) → (2,3) provokes — not (2,3) → (2,4) as this test
    // used to assert while the engine carried an extra "destination outside
    // the taker's reach" filter. Combat Superiority stops the hero in the
    // square it was leaving, so the hero never leaves (2,2).
    assert.equal(ev(events, 'Moved').interrupted, true);
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 2, elev: 0 });
  });

  it('combat superiority does not stop movement on a miss', () => {
    // GIVEN
    const r = adjacent({ passives: { features: ['combatSuperiority'] } });
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'Moved').interrupted ?? false, false);
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 5, elev: 0 });
  });
});

describe('Player-controlled opportunity attacks (decisions)', () => {
  /** A player-seated hero next to an enemy that is about to walk away. */
  function seated(): Runner {
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1' }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    return r;
  }

  it('a player opportunity attack opens a decision and suspends the move', () => {
    // GIVEN
    const r = seated();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    // THEN
    const opened = ev(events, 'DecisionOpened');
    assert.equal(opened.decision.kind, 'opportunityAttack');
    assert.equal(opened.decision.forId, 'hero');
    assert.equal(r.state.suspended?.kind, 'move');
    assert.notDeepEqual(r.at('orc').pos, { x: 6, y: 2, elev: 0 });
  });

  it('TakeOA resolves the decision and the move then continues', () => {
    // GIVEN
    const r = seated();
    const opened = ev(r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' }), 'DecisionOpened');
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: opened.decision.id });
    // THEN
    assert.equal(ev(events, 'OATaken').attackerId, 'hero');
    assert.equal(r.state.suspended, null);
    assert.deepEqual(r.at('orc').pos, { x: 6, y: 2, elev: 0 });
  });

  it('DeclineOA continues the move without an attack', () => {
    // GIVEN
    const r = seated();
    const opened = ev(r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' }), 'DecisionOpened');
    // WHEN
    const events = r.do({ type: 'DeclineOA', actorId: 'hero', decisionId: opened.decision.id });
    // THEN
    assert.equal(ev(events, 'OADeclined').attackerId, 'hero');
    noEv(events, 'OATaken');
    assert.deepEqual(r.at('orc').pos, { x: 6, y: 2, elev: 0 });
  });

  it('ResolveDecision with choice default applies the decision default choice', () => {
    // GIVEN
    const r = seated();
    const opened = ev(r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' }), 'DecisionOpened');
    const decision = opened.decision;
    assert.equal(decision.kind, 'opportunityAttack');
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: decision.id, choice: 'default' });
    // THEN
    const resolved = ev(events, 'DecisionResolved');
    assert.equal(resolved.kind, 'opportunityAttack');
    assert.equal(resolved.choice, decision.kind === 'opportunityAttack' ? decision.defaultChoice : 'take');
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.deepEqual(r.at('orc').pos, { x: 6, y: 2, elev: 0 });
  });
});
