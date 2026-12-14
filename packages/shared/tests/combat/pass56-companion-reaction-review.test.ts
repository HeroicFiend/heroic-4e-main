/**
 * Pass 56 independent companion-reaction review.
 *
 * Cost oracles are frozen from Martial Power 41-42 and Heroes of the
 * Forgotten Kingdoms 90, as retained in rules-compiler/pass49-companion-actions.md.
 * Direct state changes below model races while a decision is suspended; they do
 * not define source behavior.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, ev, evs, mba, monster, noEv, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';
import { createEncounter, replayEvents, scriptedRng } from '../../src/combat/index.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { provokeOpportunityAttacks } from '../../src/combat/engine/movement.js';
import { fireTriggers } from '../../src/combat/engine/triggers.js';
import type {
  Combatant, EncounterEvent, EncounterSetup, MonsterSetup, PowerDef, TriggerDef,
} from '../../src/combat/types.js';

type Family = 'ranger-beast' | 'sentinel-animal';
type Scene = ReturnType<typeof scene>;

const enemyRanged = power({
  id: 'review-enemy-ranged', name: 'Review Ranged Attack', keywords: ['weapon'],
  area: { kind: 'ranged', range: 30, long: 60, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
});

const enemyArea = power({
  id: 'review-enemy-area', name: 'Review Area Attack', keywords: ['implement'],
  area: { kind: 'areaBurst', size: 0, within: 30 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 8, kind: 'area', implement: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
});

function rerollPower(): PowerDef {
  return power({
    id: 'review-reroll', name: 'Review Granted Reroll', action: 'free', usage: { kind: 'encounter' },
    kind: 'utility', granted: true, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', label: 'Review Granted Reroll', then: { effects: [{ kind: 'rerollAttack' }] } },
  });
}

interface SceneOptions {
  family?: Family | null;
  kind?: 'beast' | 'animal' | 'summon' | 'character';
  acts?: 'ownersTurn' | 'ownTurn';
  auto?: boolean;
  ownerPos?: { x: number; y: number; elev: number };
  companionPos?: { x: number; y: number; elev: number };
  companionSize?: 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';
  moverPos?: { x: number; y: number; elev: number };
  blocked?: string[];
  companionPowers?: PowerDef[];
  ownerTriggers?: TriggerDef[];
  extraCompanions?: MonsterSetup[];
  extraCombatants?: Array<ReturnType<typeof pc> | MonsterSetup>;
}

function companionSetup(id: string, family: Family | null, over: Partial<MonsterSetup> = {}): MonsterSetup {
  const kind = over.companion?.kind ?? (family === 'sentinel-animal' ? 'animal' : 'beast');
  const acts = over.companion?.acts ?? 'ownersTurn';
  return monster(id, {
    name: 'Source-bound companion', side: 'party', controller: 'player:u1',
    pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 100,
    defenses: { ac: 17, fort: 15, ref: 13, will: 12 },
    companion: { kind, acts, ...(family ? { sharedMovement: family } : {}) },
    powers: [mba(20, '1d6+2', { id: `${id}-mba`, name: `${id} bite` })],
    ...over,
  });
}

function scene(opts: SceneOptions = {}) {
  const family = opts.family === undefined ? 'ranger-beast' : opts.family;
  const companion = companionSetup('companion', family, {
    pos: opts.companionPos ?? { x: 4, y: 2, elev: 0 },
    ...(opts.companionSize ? { size: opts.companionSize } : {}),
    companion: {
      kind: opts.kind ?? (family === 'sentinel-animal' ? 'animal' : family ? 'beast' : 'summon'),
      acts: opts.acts ?? 'ownersTurn',
      ...(family ? { sharedMovement: family } : {}),
    },
    ...(opts.companionPowers ? { powers: opts.companionPowers } : {}),
  });
  const owner = pc('owner', {
    name: 'Owner', controller: 'player:u1', pos: opts.ownerPos ?? { x: 2, y: 2, elev: 0 },
    initiativeBonus: 20, maxHp: 200, triggers: opts.ownerTriggers ?? [],
    companions: [companion, ...(opts.extraCompanions ?? [])],
  });
  const mover = monster('mover', {
    name: 'Provoker', controller: 'brain', pos: opts.moverPos ?? { x: 5, y: 2, elev: 0 },
    initiativeBonus: 100, maxHp: 500, powers: [enemyRanged, enemyArea],
  });
  const setup: EncounterSetup = {
    seed: 56,
    battlefield: arena(32, 12, { blocked: opts.blocked ?? [] }),
    options: {
      mode: 'delve', exploration: false,
      autoRolls: { initiative: false, saves: true, deathSaves: true, recharge: true },
      knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: opts.auto ?? false,
    },
    combatants: [owner, mover, ...(opts.extraCombatants ?? [])],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  assert.equal(r.turn(), 'mover');
  assert.equal(r.at('companion').ownerId, 'owner');
  return { setup, r };
}

function moveAway(r: Runner): EncounterEvent[] {
  const p = r.at('mover').pos;
  return r.do({ type: 'Move', actorId: 'mover', mode: 'walk', path: pathTo(cell(p.x, p.y), cell(p.x + 1, p.y)) });
}

function openMoveOA(r: Runner) {
  const d = ev(moveAway(r), 'DecisionOpened').decision;
  assert.equal(d.kind, 'opportunityAttack');
  if (d.kind !== 'opportunityAttack') throw new Error('expected opportunity-attack decision');
  return d;
}

function openAttackOA(r: Runner, kind: 'ranged' | 'area') {
  const events = kind === 'ranged'
    ? r.do({ type: 'Attack', actorId: 'mover', powerId: enemyRanged.id, targetIds: ['owner'] })
    : r.do({ type: 'Attack', actorId: 'mover', powerId: enemyArea.id, targetIds: ['owner'], origin: { x: r.at('owner').pos.x, y: r.at('owner').pos.y } });
  const d = ev(events, 'DecisionOpened').decision;
  assert.equal(d.kind, 'opportunityAttack');
  if (d.kind !== 'opportunityAttack') throw new Error('expected opportunity-attack decision');
  assert.equal(r.state.suspended?.kind, 'attack');
  return d;
}

function actionSpends(events: EncounterEvent[], id: string, action: 'immediate' | 'opportunity'): EncounterEvent[] {
  return events.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === id && e.body.action === action);
}

function verifyReplay(s: Scene): void {
  const replay = replayEvents(s.setup, JSON.parse(JSON.stringify(s.r.log)), s.r.state.rngLog);
  assert.deepEqual(replay.rejected, []);
  assert.equal(replay.rolls.used, replay.rolls.recorded);
  assert.deepEqual(replay.state, s.r.state);
}

function rejectionStableState(state: Scene['r']['state']): unknown {
  const copy = structuredClone(state);
  copy.version = 0;
  copy.lastCmd = 0;
  copy.lastSeq = 0;
  return copy;
}

function addCondition(c: Combatant, kind: 'dazed' | 'stunned' | 'unconscious', data?: Record<string, unknown>): void {
  c.conditions.push({ id: `review-${kind}`, kind, sourceId: null, duration: { kind: 'permanent' }, ...(data ? { data } : {}) } as never);
}

describe('pass56 printed companion command costs', () => {
  for (const [family, actionCost, spentAction] of [
    ['ranger-beast', 'immediateInterrupt', 'immediate'],
    ['sentinel-animal', 'opportunity', 'opportunity'],
  ] as const) {
    it(`${family} offer preserves the companion seat; explicit commit spends the printed owner cost once before the roll`, () => {
      const s = scene({ family });
      const ownerBefore = structuredClone(s.r.at('owner').actions);
      const companionBefore = structuredClone(s.r.at('companion').actions);
      const rngBefore = s.r.state.rngLog.length;
      const d = openMoveOA(s.r);
      assert.equal(d.forId, 'companion');
      assert.equal(s.r.at(d.forId).controller, 'player:u1');
      assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost });
      assert.deepEqual(s.r.at('owner').actions, ownerBefore, 'an offer does not pay');
      assert.deepEqual(s.r.at('companion').actions, companionBefore, 'an offer does not consume the creature OA');
      assert.equal(s.r.state.rngLog.length, rngBefore, 'an offer does not roll');

      s.r.d20(10).die(6, 2);
      const events = s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
      assert.equal(actionSpends(events, 'owner', spentAction).length, 1);
      assert.equal(actionSpends(events, 'companion', 'opportunity').length, 1);
      const paidAt = events.findIndex(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'owner');
      const rolledAt = events.findIndex(e => e.body.type === 'AttackResolved' && e.body.attackerId === 'companion');
      assert.ok(paidAt >= 0 && rolledAt > paidAt, 'owner payment precedes companion RNG resolution');
      assert.deepEqual(
        { standard: s.r.at('owner').actions.standard, move: s.r.at('owner').actions.move, minor: s.r.at('owner').actions.minor },
        { standard: ownerBefore.standard, move: ownerBefore.move, minor: ownerBefore.minor },
        'the nested free MBA does not add a normal owner-action charge',
      );
      if (family === 'ranger-beast') assert.equal(s.r.at('owner').actions.immediateUsedRound, s.r.state.round);
      else assert.ok(s.r.at('owner').actions.oaUsedThisTurnAgainst.length > 0);
      verifyReplay(s);
    });
  }

  it('decline and an invalid actor spend nothing; rejected state is immutable', () => {
    const s = scene();
    const d = openMoveOA(s.r);
    const beforeInvalid = rejectionStableState(s.r.state);
    const invalid = s.r.tryDo({ type: 'TakeOA', actorId: 'owner', decisionId: d.id });
    assert.equal(invalid.legality.legal, false);
    assert.deepEqual(rejectionStableState(s.r.state), beforeInvalid);
    const beforeDecline = structuredClone(s.r.at('owner').actions);
    const declined = s.r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id });
    noEv(declined, 'OATaken');
    assert.deepEqual(s.r.at('owner').actions, beforeDecline);
    assert.equal(s.r.state.rngLog.length, 0);
  });

  it('a resolved OA decision cannot be committed twice or spend either allowance twice', () => {
    const s = scene({ family: 'sentinel-animal' });
    const d = openMoveOA(s.r);
    s.r.d20(10).die(6, 2);
    s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    const before = rejectionStableState(s.r.state);
    const ownerSpendCount = actionSpends(s.r.log, 'owner', 'opportunity').length;
    const creatureSpendCount = actionSpends(s.r.log, 'companion', 'opportunity').length;
    const repeated = s.r.tryDo({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(repeated.legality.legal, false);
    assert.deepEqual(rejectionStableState(s.r.state), before);
    assert.equal(actionSpends(s.r.log, 'owner', 'opportunity').length, ownerSpendCount);
    assert.equal(actionSpends(s.r.log, 'companion', 'opportunity').length, creatureSpendCount);
  });

  it('explicit commit revalidates owner and taker resources and never trusts the displayed annotation', () => {
    for (const stale of ['owner', 'taker'] as const) {
      const s = scene();
      const d = openMoveOA(s.r);
      if (stale === 'owner') s.r.at('owner').actions.immediateUsedRound = s.r.state.round;
      else s.r.at('companion').actions.oaUsedThisTurnAgainst.push('mover');
      d.commandCost = { payerId: 'companion', actionCost: 'opportunity' };
      const before = rejectionStableState(s.r.state);
      const rejected = s.r.tryDo({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
      assert.equal(rejected.legality.legal, false);
      assert.deepEqual(rejectionStableState(s.r.state), before);
      assert.equal(s.r.state.rngLog.length, 0);
    }

    const valid = scene();
    const d = openMoveOA(valid.r);
    d.commandCost = { payerId: 'companion', actionCost: 'opportunity' };
    valid.r.d20(10).die(6, 2);
    const events = valid.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(actionSpends(events, 'owner', 'immediate').length, 1, 'current source policy overrides stale UI data');
    assert.equal(actionSpends(events, 'owner', 'opportunity').length, 0);
  });

  it('a stale cannot-attack restriction rejects the actual MBA before owner payment or RNG', () => {
    const s = scene({ family: 'ranger-beast' });
    const d = openMoveOA(s.r);
    s.r.at('companion').conditions.push({
      id: 'review-cannot-attack', kind: 'restricted', sourceId: null, duration: { kind: 'permanent' },
      data: { forbids: ['attacks'] },
    } as never);
    const before = rejectionStableState(s.r.state);
    const rejected = s.r.tryDo({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(rejected.legality.legal, false);
    assert.deepEqual(rejectionStableState(s.r.state), before);
    assert.equal(actionSpends(s.r.log, 'owner', 'immediate').length, 0);
    assert.equal(actionSpends(s.r.log, 'companion', 'opportunity').length, 0);
    assert.equal(s.r.state.rngLog.length, 0);
  });

  it('stale target geometry rejects the actual MBA before owner payment or RNG', () => {
    const s = scene({ family: 'sentinel-animal' });
    const d = openMoveOA(s.r);
    s.r.at('mover').pos = { x: 12, y: 2, elev: 0 };
    const before = rejectionStableState(s.r.state);
    const rejected = s.r.tryDo({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(rejected.legality.legal, false);
    assert.deepEqual(rejectionStableState(s.r.state), before);
    assert.equal(actionSpends(s.r.log, 'owner', 'opportunity').length, 0);
    assert.equal(actionSpends(s.r.log, 'companion', 'opportunity').length, 0);
    assert.equal(s.r.state.rngLog.length, 0);
  });

  it('two Ranger companions compete for one owner immediate while each retains a separate creature OA allowance', () => {
    const second = companionSetup('companion-2', 'ranger-beast', { pos: { x: 4, y: 3, elev: 0 } });
    const s = scene({ family: 'ranger-beast', auto: true, extraCompanions: [second] });
    s.r.d20(10).die(6, 2);
    const events = moveAway(s.r);
    assert.equal(actionSpends(events, 'owner', 'immediate').length, 1);
    assert.equal(evs(events, 'AttackResolved').filter(e => e.attackerId === 'companion' || e.attackerId === 'companion-2').length, 1);
    assert.equal(s.r.at('companion').actions.oaUsedThisTurnAgainst.length + s.r.at('companion-2').actions.oaUsedThisTurnAgainst.length, 1);
  });
});

describe('pass56 commandability and restrictions', () => {
  it('Sentinel range 20 is inclusive through blocked LOS/LOE, and attack-only opportunity restrictions do not block the nonattack command', () => {
    const s = scene({
      family: 'sentinel-animal', ownerPos: { x: 2, y: 2, elev: 0 },
      companionPos: { x: 22, y: 2, elev: 0 }, moverPos: { x: 23, y: 2, elev: 0 }, blocked: ['12,2'],
    });
    s.r.at('owner').conditions.push({
      id: 'review-attack-only', kind: 'noOpportunityActions', sourceId: 'mover', duration: { kind: 'permanent' },
      data: { vsId: 'mover', opportunityAttacksOnly: true },
    } as never);
    const d = openMoveOA(s.r);
    assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost: 'opportunity' });
    s.r.d20(10).die(6, 2);
    const events = s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(actionSpends(events, 'owner', 'opportunity').length, 1);
  });

  it('Sentinel range 20 measures nearest occupied squares for a Large companion, not anchor points', () => {
    const s = scene({
      family: 'sentinel-animal', ownerPos: { x: 22, y: 2, elev: 0 },
      companionPos: { x: 1, y: 2, elev: 0 }, companionSize: 'large', moverPos: { x: 3, y: 2, elev: 0 },
    });
    assert.equal(Math.abs(s.r.at('owner').pos.x - s.r.at('companion').pos.x), 21, 'anchor control');
    const d = openMoveOA(s.r);
    assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost: 'opportunity' });
  });

  it('Ranger positive sight commands, while a blocked owner line stays unresolved although the beast sees the foe', () => {
    const visible = scene({ family: 'ranger-beast' });
    const visibleDecision = openMoveOA(visible.r);
    assert.deepEqual(visibleDecision.commandCost, { payerId: 'owner', actionCost: 'immediateInterrupt' });

    // 0.8.330: a wall three squares long between owner and foe, not one square — the owner sees past a lone pillar now
    // (line of sight traces from a corner of the viewer's square, PHB p.273).
    const ranger = scene({ family: 'ranger-beast', blocked: ['3,1', '3,2', '3,3'] });
    assert.equal(ranger.r.at('companion').conditions.some(c => c.kind === 'blinded'), false);
    assert.equal(Math.max(
      Math.abs(ranger.r.at('companion').pos.x - ranger.r.at('mover').pos.x),
      Math.abs(ranger.r.at('companion').pos.y - ranger.r.at('mover').pos.y),
    ), 1, 'the beast can see and threaten the provoking foe');
    const rangerBefore = structuredClone(ranger.r.at('owner').actions);
    const rangerEvents = moveAway(ranger.r);
    noEv(rangerEvents, 'DecisionOpened');
    noEv(rangerEvents, 'OATaken');
    assert.deepEqual(ranger.r.at('owner').actions, rangerBefore);
  });

  it('Ranger unobstructed sight remains commandable across differing room labels', () => {
    const s = scene({ family: 'ranger-beast' });
    s.r.at('owner').roomId = 'owner-label';
    s.r.at('companion').roomId = 'companion-label';
    const d = openMoveOA(s.r);
    assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost: 'immediateInterrupt' });
  });

  it('Ranger owner absence permits an owner-free OA; dead Sentinel owner does not create indefinite independence', () => {
    const ranger = scene({ family: 'ranger-beast' });
    ranger.r.at('owner').status.removed = true;
    const rangerBefore = structuredClone(ranger.r.at('owner').actions);
    const rangerDecision = openMoveOA(ranger.r);
    assert.equal(rangerDecision.commandCost, undefined);
    ranger.r.d20(10).die(6, 2);
    const rangerEvents = ranger.r.do({ type: 'TakeOA', actorId: rangerDecision.forId, decisionId: rangerDecision.id });
    assert.equal(actionSpends(rangerEvents, 'companion', 'opportunity').length, 1);
    assert.equal(actionSpends(rangerEvents, 'owner', 'immediate').length, 0);
    assert.deepEqual(ranger.r.at('owner').actions, rangerBefore);

    const sentinel = scene({ family: 'sentinel-animal' });
    sentinel.r.at('owner').status.dead = true;
    const sentinelBefore = structuredClone(sentinel.r.at('owner').actions);
    const sentinelEvents = moveAway(sentinel.r);
    noEv(sentinelEvents, 'DecisionOpened');
    noEv(sentinelEvents, 'OATaken');
    assert.deepEqual(sentinel.r.at('owner').actions, sentinelBefore);
  });

  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    it(`${family} refuses a dazed or exhausted owner without inventing independence`, () => {
      for (const blocked of ['dazed', 'exhausted'] as const) {
        const s = scene({ family });
        if (blocked === 'dazed') addCondition(s.r.at('owner'), 'dazed');
        else if (family === 'ranger-beast') s.r.at('owner').actions.immediateUsedRound = s.r.state.round;
        else s.r.at('owner').actions.oaUsedThisTurnAgainst.push('mover');
        const before = structuredClone(s.r.at('owner').actions);
        const events = moveAway(s.r);
        noEv(events, 'DecisionOpened');
        noEv(events, 'OATaken');
        assert.deepEqual(s.r.at('owner').actions, before);
        assert.equal(s.r.state.rngLog.length, 0);
      }
    });

    for (const condition of ['stunned', 'unconscious'] as const) {
      it(`${family} known-${condition} owner permits the creature's owner-free independent OA`, () => {
        const s = scene({ family });
        addCondition(s.r.at('owner'), condition);
        const ownerBefore = structuredClone(s.r.at('owner').actions);
        const d = openMoveOA(s.r);
        assert.equal(d.commandCost, undefined);
        s.r.d20(10).die(6, 2);
        const events = s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
        assert.equal(actionSpends(events, 'companion', 'opportunity').length, 1);
        assert.equal(actionSpends(events, 'owner', 'immediate').length + actionSpends(events, 'owner', 'opportunity').length, 0);
        assert.deepEqual(s.r.at('owner').actions, ownerBefore);
      });
    }
  }

  it('Sentinel beyond range 20 takes its independent OA without an owner opportunity charge', () => {
    const s = scene({
      family: 'sentinel-animal', ownerPos: { x: 2, y: 2, elev: 0 },
      companionPos: { x: 23, y: 2, elev: 0 }, moverPos: { x: 24, y: 2, elev: 0 },
    });
    const ownerBefore = structuredClone(s.r.at('owner').actions);
    const d = openMoveOA(s.r);
    assert.equal(d.commandCost, undefined);
    s.r.d20(10).die(6, 2);
    const events = s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    assert.equal(actionSpends(events, 'companion', 'opportunity').length, 1);
    assert.equal(actionSpends(events, 'owner', 'opportunity').length, 0);
    assert.deepEqual(s.r.at('owner').actions, ownerBefore);
  });

  it('the companion OA gate remains separate: dazed, stunned, and unconscious takers are never offered', () => {
    for (const condition of ['dazed', 'stunned', 'unconscious'] as const) {
      const s = scene({ family: 'sentinel-animal' });
      addCondition(s.r.at('companion'), condition);
      const events = moveAway(s.r);
      noEv(events, 'DecisionOpened');
      noEv(events, 'OATaken');
      assert.equal(s.r.state.rngLog.length, 0);
    }
  });

  it('neither owner command is available on the owner turn', () => {
    for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
      const s = scene({ family, auto: true });
      s.r.state.turnIndex = s.r.state.order.indexOf('owner');
      const ctx = new Ctx(s.r.state, scriptedRng(56), 900);
      provokeOpportunityAttacks(ctx, s.r.at('mover'), 'ranged', null);
      assert.equal(evs(ctx.events, 'OATaken').length, 0);
      assert.equal(actionSpends(ctx.events, 'owner', family === 'ranger-beast' ? 'immediate' : 'opportunity').length, 0);
      assert.equal(s.r.state.rngLog.length, 0);
    }
  });

  for (const [kind, acts] of [['summon', 'ownersTurn'], ['character', 'ownTurn']] as const) {
    it(`${kind} OA behavior remains self-paid and has no companion command annotation`, () => {
      const s = scene({ family: null, kind, acts });
      const ownerBefore = structuredClone(s.r.at('owner').actions);
      const d = openMoveOA(s.r);
      assert.equal(d.commandCost, undefined);
      s.r.d20(10).die(6, 2);
      const events = s.r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
      assert.equal(actionSpends(events, 'companion', 'opportunity').length, 1);
      assert.equal(actionSpends(events, 'owner', 'immediate').length + actionSpends(events, 'owner', 'opportunity').length, 0);
      assert.deepEqual(s.r.at('owner').actions, ownerBefore);
    });
  }
});

describe('pass56 default dispatch, suspension, and shared opportunity allowance', () => {
  for (const attackKind of ['ranged', 'area'] as const) {
    it(`host default take revalidates cost and resumes the parked ${attackKind} attack exactly once`, () => {
      const s = scene({ family: 'ranger-beast' });
      const d = openAttackOA(s.r, attackKind);
      s.r.d20(10, 10).die(6, 2);
      const events = s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
      assert.equal(actionSpends(events, 'owner', 'immediate').length, 1);
      assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 1);
      assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'mover').length, 1);
      assert.equal(s.r.state.suspended, null);
      verifyReplay(s);
    });
  }

  it('host default decline resumes a parked ranged attack without command payment', () => {
    const s = scene({ family: 'ranger-beast' });
    const d = openAttackOA(s.r, 'ranged');
    d.defaultChoice = 'decline'; // Synthetic recovery sentinel; the source cost oracle is unchanged.
    s.r.d20(10);
    const events = s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(actionSpends(events, 'owner', 'immediate').length, 0);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 0);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'mover').length, 1);
    assert.equal(s.r.state.suspended, null);
  });

  it('host default take with a stale owner cost declines safely and resumes the parked area attack once', () => {
    const s = scene({ family: 'ranger-beast' });
    const d = openAttackOA(s.r, 'area');
    s.r.at('owner').actions.immediateUsedRound = s.r.state.round;
    const ownerBefore = structuredClone(s.r.at('owner').actions);
    s.r.d20(10);
    const events = s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(actionSpends(events, 'owner', 'immediate').length, 0);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 0);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'mover').length, 1);
    assert.deepEqual(s.r.at('owner').actions, ownerBefore);
    assert.equal(s.r.state.suspended, null);
  });

  it('a default-taken OA may pause for a granted reroll and still resumes its ranged parent exactly once', () => {
    const s = scene({
      family: 'ranger-beast',
      companionPowers: [mba(0, '1d6+2', { id: 'companion-mba', name: 'Companion bite' }), rerollPower()],
    });
    const d = openAttackOA(s.r, 'ranged');
    const ownerNormalBefore = {
      standard: s.r.at('owner').actions.standard,
      move: s.r.at('owner').actions.move,
      minor: s.r.at('owner').actions.minor,
    };
    s.r.d20(2);
    const afterDefault = s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    const nested = ev(afterDefault, 'DecisionOpened').decision;
    assert.equal(nested.kind, 'attackRoll');
    assert.equal(nested.forId, 'companion');
    assert.equal(s.r.state.suspended?.kind, 'attack');
    assert.equal(s.r.state.suspended?.kind === 'attack' && s.r.state.suspended.parent?.kind, 'attack');

    s.r.d20(18, 10).die(6, 2);
    s.r.do({ type: 'Interrupt', actorId: 'companion', decisionId: nested.id, powerId: 'review-reroll' });
    assert.equal(actionSpends(s.r.log, 'owner', 'immediate').length, 1);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 1);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'mover').length, 1);
    assert.deepEqual({
      standard: s.r.at('owner').actions.standard,
      move: s.r.at('owner').actions.move,
      minor: s.r.at('owner').actions.minor,
    }, ownerNormalBefore, 'the granted free child does not add a normal owner-action charge');
    assert.equal(s.r.state.suspended, null);
    verifyReplay(s);
  });

  it('an ordinary owner OA and a Sentinel companion command compete for the same owner opportunity action', () => {
    const s = scene({ family: 'sentinel-animal', auto: true, ownerPos: { x: 4, y: 3, elev: 0 } });
    s.r.d20(10).die(8, 2).die(6, 2);
    const events = moveAway(s.r);
    const attacks = evs(events, 'AttackResolved').filter(e => e.attackerId === 'owner' || e.attackerId === 'companion');
    assert.equal(attacks.length, 1);
    assert.equal(actionSpends(events, 'owner', 'opportunity').length, 1);
  });

  it('an owner opportunity trigger and a Sentinel companion command compete in the same active turn', () => {
    // pass69 team GAP-1 (fixture corrected, with the fix): the engine no longer makes a candidate of a trigger
    // whose response is EMPTY — one such trigger (Combat Challenge's granted card) was spending a Fighter's one
    // immediate action of the round and doing nothing. This probe is about the allowance bookkeeping, not the
    // payload, so its synthetic trigger is given a real one.
    const ownerOpportunity: TriggerDef = {
      when: 'allyHit', who: 'ally', actionCost: 'opportunity', auto: true, label: 'Review owner opportunity',
      then: { effects: [{ kind: 'damage', damage: { dice: '1', type: [], auto: true }, who: 'target' }] },
    };
    const ally = pc('ally', { side: 'party', controller: 'brain', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 100 });
    const s = scene({ family: 'sentinel-animal', auto: true, ownerTriggers: [ownerOpportunity], extraCombatants: [ally] });
    const ctx = new Ctx(s.r.state, scriptedRng(56), 902);
    fireTriggers(ctx, { when: 'allyHit', subjectId: 'ally', otherId: 'mover', phase: 'reaction' });
    assert.equal(actionSpends(ctx.events, 'owner', 'opportunity').length, 1);
    provokeOpportunityAttacks(ctx, s.r.at('mover'), 'ranged', null);
    assert.equal(evs(ctx.events, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 0);
    assert.equal(actionSpends(ctx.events, 'owner', 'opportunity').length, 1);
  });

  it('different provoking creatures in one active turn cannot mint a second Sentinel owner allowance', () => {
    const secondMover = monster('mover-2', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 50, maxHp: 500, powers: [enemyRanged] });
    const s = scene({ family: 'sentinel-animal', auto: true, extraCombatants: [secondMover] });
    const ctx = new Ctx(s.r.state, scriptedRng(56), 901);
    provokeOpportunityAttacks(ctx, s.r.at('mover'), 'ranged', null);
    s.r.at('companion').actions.oaUsedThisTurnAgainst = []; // Isolate the owner's same-turn allowance.
    provokeOpportunityAttacks(ctx, s.r.at('mover-2'), 'ranged', null);
    assert.equal(evs(ctx.events, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 1);
    assert.equal(actionSpends(ctx.events, 'owner', 'opportunity').length, 1);
  });

  it('the Sentinel owner opportunity allowance replenishes when the same enemy receives its next turn', () => {
    const s = scene({ family: 'sentinel-animal', auto: true });
    s.r.d20(10, 10, 10, 10).die(6, 2, 2);
    s.r.do({ type: 'Attack', actorId: 'mover', powerId: enemyRanged.id, targetIds: ['owner'] });
    s.r.endTurn();
    s.r.endTurn();
    assert.equal(s.r.turn(), 'mover');
    s.r.do({ type: 'Attack', actorId: 'mover', powerId: enemyRanged.id, targetIds: ['owner'] });
    assert.equal(actionSpends(s.r.log, 'owner', 'opportunity').length, 2);
    assert.equal(evs(s.r.log, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 2);
    verifyReplay(s);
  });
});

describe('pass56 OA trigger geometry and scope regressions', () => {
  it('an ordinary taker cannot make an OA during its own active turn', () => {
    const s = scene({ family: null, kind: 'summon', acts: 'ownTurn', auto: true });
    s.r.state.turnIndex = s.r.state.order.indexOf('companion');
    const ctx = new Ctx(s.r.state, scriptedRng(56), 906);
    provokeOpportunityAttacks(ctx, s.r.at('mover'), 'ranged', null);
    noEv(ctx.events, 'OAProvoked');
    noEv(ctx.events, 'OATaken');
    noEv(ctx.events, 'AttackResolved');
    assert.equal(s.r.state.rngLog.length, 0);
  });

  it('move-only immunity suppresses movement provocation but not a ranged-attack provocation', () => {
    const ranged = scene({ family: 'ranger-beast' });
    ranged.r.at('mover').conditions.push({
      id: 'review-move-immunity-ranged', kind: 'noProvokeMove', sourceId: null, duration: { kind: 'permanent' },
      data: { vsId: 'companion' },
    } as never);
    const d = openAttackOA(ranged.r, 'ranged');
    assert.equal(d.forId, 'companion');
    assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost: 'immediateInterrupt' });

    const movement = scene({ family: 'ranger-beast' });
    movement.r.at('mover').conditions.push({
      id: 'review-move-immunity-move', kind: 'noProvokeMove', sourceId: null, duration: { kind: 'permanent' },
      data: { vsId: 'companion' },
    } as never);
    const events = moveAway(movement.r);
    noEv(events, 'DecisionOpened');
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });

  it('an unsupported after-move MBA does not debit the owner, consume the taker allowance, or roll', () => {
    const s = scene({ family: 'ranger-beast', auto: true });
    const from = { ...s.r.at('mover').pos };
    s.r.at('mover').pos = { x: from.x + 1, y: from.y, elev: from.elev };
    const ctx = new Ctx(s.r.state, scriptedRng(56), 907);
    provokeOpportunityAttacks(ctx, s.r.at('mover'), 'move', from);
    noEv(ctx.events, 'OATaken');
    noEv(ctx.events, 'AttackResolved');
    assert.equal(actionSpends(ctx.events, 'owner', 'immediate').length, 0);
    assert.equal(actionSpends(ctx.events, 'companion', 'opportunity').length, 0);
    assert.equal(s.r.state.rngLog.length, 0);
  });

  it('Threatening Reach 2 produces a taken OA with a resolved hit and damage', () => {
    const s = scene({ family: null, kind: 'summon', acts: 'ownTurn', auto: true, companionPos: { x: 4, y: 2, elev: 0 }, moverPos: { x: 2, y: 2, elev: 0 } });
    s.r.at('companion').reach = 2;
    s.r.at('companion').passives.traits.push('threateningReach');
    const hpBefore = s.r.at('mover').hp;
    s.r.d20(10).die(6, 2);
    const events = s.r.do({ type: 'Move', actorId: 'mover', mode: 'walk', path: pathTo(cell(2, 2), cell(1, 2)) });
    assert.equal(evs(events, 'OATaken').filter(e => e.attackerId === 'companion').length, 1);
    assert.equal(evs(events, 'AttackResolved').filter(e => e.attackerId === 'companion').length, 1);
    assert.ok(s.r.at('mover').hp < hpBefore, 'the threatening-reach OA is not a phantom event');
  });
});
