import assert from 'node:assert/strict';
import test from 'node:test';
import { createEncounter } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';
import { scriptedRng } from '../../src/combat/rng.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { provokeOpportunityAttacks } from '../../src/combat/engine/movement.js';
import type { CompanionInfo, EncounterSetup, PowerDef } from '../../src/combat/types.js';
import { arena, mba, monster, pc, power, runner, type Runner } from './harness.js';

type Family = 'ranger-beast' | 'sentinel-animal';

function reroll(): PowerDef {
  return power({
    id: 'pw-companion-reroll', name: 'Companion Reroll', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] }, label: 'Companion Reroll' },
  });
}

function companion(id: string, family: Family, x = 5, y = 3, extra: { powers?: PowerDef[]; controller?: string } = {}) {
  const info: CompanionInfo = {
    kind: family === 'ranger-beast' ? 'beast' : 'animal',
    acts: 'ownersTurn',
    sharedMovement: family,
  };
  return monster(id, {
    side: 'party', controller: extra.controller ?? 'host', ownerId: 'owner', companion: info,
    pos: { x, y, elev: 0 }, initiativeBonus: 50, maxHp: 60,
    powers: extra.powers ?? [mba(20, '1d4', { id: `pw-${id}-mba`, name: `${id} bite` })],
  });
}

function scene(family: Family, options: { manual?: boolean; ownerX?: number; companions?: ReturnType<typeof companion>[]; battlefield?: ReturnType<typeof arena>; foePowers?: PowerDef[] } = {}) {
  const setup: EncounterSetup = {
    seed: 56,
    battlefield: options.battlefield ?? arena(40, 20),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: !options.manual },
    combatants: [
      pc('owner', { controller: 'host', initiativeBonus: 100, pos: { x: options.ownerX ?? 3, y: 3, elev: 0 }, maxHp: 80 }),
      ...(options.companions ?? [companion('pet', family)]),
      monster('foe', { controller: 'brain', initiativeBonus: 0, pos: { x: 6, y: 3, elev: 0 }, maxHp: 500, hp: 500, powers: options.foePowers ?? [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('foe');
  return { r, setup };
}

function moveAway(r: Runner, x = 7) {
  return r.do({ type: 'Move', actorId: 'foe', mode: 'walk', path: [{ x, y: 3 }] });
}

function decision(r: Runner) {
  const d = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
  assert.ok(d && d.kind === 'opportunityAttack');
  return d;
}

function attackCount(r: Runner, attackerId = 'pet') {
  return r.log.filter(e => e.body.type === 'AttackResolved' && e.body.attackerId === attackerId).length;
}

function replayExactly(setup: EncounterSetup, r: Runner, rejected = 0) {
  const replayed = replayEvents(structuredClone(setup), JSON.parse(JSON.stringify(r.log)), r.state.rngLog);
  assert.deepEqual(replayed.state, r.state);
  assert.equal(replayed.rejected.length, rejected);
  assert.equal(replayed.rolls.used, replayed.rolls.recorded);
}

test('source oracles: Ranger owner immediate interrupt and Sentinel owner opportunity action', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    const { r } = scene(family);
    r.d20(10).die(4, 2);
    const events = moveAway(r);
    assert.equal(events.some(e => e.body.type === 'AttackResolved' && e.body.attackerId === 'pet'), true);
    assert.deepEqual(r.at('pet').actions.oaUsedThisTurnAgainst, ['foe']);
    if (family === 'ranger-beast') {
      assert.equal(r.at('owner').actions.immediateUsedRound, r.state.round);
      assert.deepEqual(r.at('owner').actions.oaUsedThisTurnAgainst, []);
    } else {
      assert.equal(r.at('owner').actions.immediateUsedRound, null);
      assert.deepEqual(r.at('owner').actions.oaUsedThisTurnAgainst, ['foe']);
    }
  }
});

test('manual offer stays addressed to the companion and exposes the owner command cost', () => {
  for (const [family, actionCost] of [['ranger-beast', 'immediateInterrupt'], ['sentinel-animal', 'opportunity']] as const) {
    const { r } = scene(family, { manual: true });
    moveAway(r);
    const d = decision(r);
    assert.equal(d.forId, 'pet');
    assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost });
    assert.equal(r.at('owner').actions.immediateUsedRound, null);
    assert.deepEqual(r.at('owner').actions.oaUsedThisTurnAgainst, []);
  }
});

test('explicit and default commits recompute and spend the owner cost exactly once', () => {
  for (const [family, choice] of [['ranger-beast', 'explicit'], ['sentinel-animal', 'default']] as const) {
    const { r, setup } = scene(family, { manual: true });
    moveAway(r);
    const d = decision(r);
    r.d20(10).die(4, 2);
    if (choice === 'explicit') r.do({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
    else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(attackCount(r), 1);
    const ownerAction = family === 'ranger-beast' ? 'immediate' : 'opportunity';
    assert.equal(r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'owner' && e.body.action === ownerAction).length, 1);
    replayExactly(setup, r);
  }
});

test('declined and stale explicit decisions spend no owner cost and consume no RNG', () => {
  const declined = scene('ranger-beast', { manual: true });
  moveAway(declined.r);
  const dd = decision(declined.r);
  const rngBeforeDecline = declined.r.state.rngLog.length;
  declined.r.do({ type: 'DeclineOA', actorId: dd.forId, decisionId: dd.id });
  assert.equal(declined.r.state.rngLog.length, rngBeforeDecline);
  assert.equal(declined.r.at('owner').actions.immediateUsedRound, null);
  assert.equal(attackCount(declined.r), 0);

  const stale = scene('ranger-beast', { manual: true });
  moveAway(stale.r);
  const sd = decision(stale.r);
  stale.r.at('owner').actions.immediateUsedRound = stale.r.state.round;
  const before = structuredClone(stale.r.state);
  const rngBefore = stale.r.state.rngLog.length;
  const refused = stale.r.tryDo({ type: 'TakeOA', actorId: sd.forId, decisionId: sd.id });
  assert.equal(refused.legality.legal, false);
  assert.match(refused.legality.reasons.join(' '), /immediate action already used/);
  assert.equal(stale.r.state.rngLog.length, rngBefore);
  assert.deepEqual(stale.r.at('owner').actions, before.combatants.owner.actions);
  assert.deepEqual(stale.r.at('pet').actions, before.combatants.pet.actions);
  assert.deepEqual(stale.r.state.pendingDecisions, before.pendingDecisions);
  assert.deepEqual(stale.r.state.suspended, before.suspended);
});

test('stale default decision declines and resumes without RNG or owner debit', () => {
  const { r } = scene('sentinel-animal', { manual: true });
  moveAway(r);
  const d = decision(r);
  r.at('owner').actions.oaUsedThisTurnAgainst.push('foe');
  const rngBefore = r.state.rngLog.length;
  const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
  assert.equal(events.some(e => e.body.type === 'OATaken'), false);
  assert.equal(events.some(e => e.body.type === 'OADeclined'), true);
  assert.equal(r.state.rngLog.length, rngBefore);
  assert.equal(attackCount(r), 0);
  assert.equal(r.at('foe').pos.x, 7);
});

test('stale melee-basic legality rejects before owner or creature debit and before RNG', () => {
  const { r } = scene('ranger-beast', { manual: true });
  moveAway(r);
  const d = decision(r);
  r.at('pet').conditions.push({ id: 'cannot-attack', kind: 'restricted', sourceId: null, duration: { kind: 'saveEnds' }, data: { forbids: ['attacks'] } } as never);
  const ownerBefore = structuredClone(r.at('owner').actions);
  const petBefore = structuredClone(r.at('pet').actions);
  const rngBefore = r.state.rngLog.length;
  const refused = r.tryDo({ type: 'TakeOA', actorId: d.forId, decisionId: d.id });
  assert.equal(refused.legality.legal, false);
  assert.deepEqual(r.at('owner').actions, ownerBefore);
  assert.deepEqual(r.at('pet').actions, petBefore);
  assert.equal(r.state.rngLog.length, rngBefore);
  assert.equal(r.state.pendingDecisions.some(x => x.id === d.id), true);
});

test('movement-only no-provoke does not suppress an adjacent ranged provoke', () => {
  const shot = power({
    id: 'foe-shot', name: 'Foe Shot', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    attack: { kind: 'ranged', vs: 'ac', bonus: 10 }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
  });
  const { r } = scene('ranger-beast', { manual: true, foePowers: [shot] });
  r.at('foe').conditions.push({ id: 'safe-movement', kind: 'noProvokeMove', sourceId: null, duration: { kind: 'saveEnds' } } as never);
  r.do({ type: 'Attack', actorId: 'foe', powerId: shot.id, targetIds: ['owner'] });
  const d = decision(r);
  assert.equal(d.provokedBy, 'ranged');
  assert.deepEqual(d.commandCost, { payerId: 'owner', actionCost: 'immediateInterrupt' });
});

test('an ordinary creature cannot spend an opportunity action on its own turn', () => {
  const generic = monster('pet', { side: 'party', controller: 'brain', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 50, powers: [mba(20, '1d4')] });
  const { r } = scene('ranger-beast', { companions: [generic] });
  r.state.turnIndex = r.state.order.indexOf('pet');
  const ctx = new Ctx(r.state, scriptedRng(56), 5600);
  provokeOpportunityAttacks(ctx, r.at('foe'), 'ranged', null);
  assert.equal(ctx.events.some(e => e.body.type === 'OATaken'), false);
  assert.deepEqual(r.at('pet').actions.oaUsedThisTurnAgainst, []);
  assert.equal(r.state.rngLog.length, 3, 'only the encounter initiative rolls exist');
});

test('Threatening Reach extends the actual OA basic attack and applies damage', () => {
  const threatening = monster('pet', {
    side: 'party', controller: 'brain', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 50,
    reach: 2, passives: { traits: ['threateningReach'] }, powers: [mba(20, '1d4', { id: 'threatening-mba' })],
  });
  const { r } = scene('ranger-beast', { companions: [threatening] });
  r.at('foe').pos = { x: 7, y: 3, elev: 0 };
  const hpBefore = r.at('foe').hp;
  r.d20(10).die(4, 2);
  const events = moveAway(r, 8);
  assert.equal(events.some(e => e.body.type === 'OAProvoked' && e.body.byId === 'pet'), true);
  assert.equal(events.some(e => e.body.type === 'OATaken' && e.body.attackerId === 'pet'), true);
  assert.equal(events.some(e => e.body.type === 'AttackResolved' && e.body.attackerId === 'pet'), true);
  assert.ok(r.at('foe').hp < hpBefore);
});

test('one owner allowance permits only one of two commanded companions', () => {
  for (const family of ['ranger-beast', 'sentinel-animal'] as const) {
    const pets = [companion('pet-a', family, 5, 2), companion('pet-b', family, 5, 4)];
    const { r } = scene(family, { companions: pets });
    r.d20(10).die(4, 2);
    moveAway(r);
    assert.equal(attackCount(r, 'pet-a') + attackCount(r, 'pet-b'), 1);
    assert.equal(r.at('pet-a').actions.oaUsedThisTurnAgainst.length + r.at('pet-b').actions.oaUsedThisTurnAgainst.length, 1);
  }
});

test('Sentinel command is a nonattack opportunity action for owner restrictions', () => {
  const attackOnly = scene('sentinel-animal');
  attackOnly.r.at('owner').conditions.push({ id: 'attack-only', kind: 'noOpportunityActions', sourceId: null, duration: { kind: 'saveEnds' }, data: { opportunityAttacksOnly: true } } as never);
  attackOnly.r.d20(10).die(4, 2);
  moveAway(attackOnly.r);
  assert.equal(attackCount(attackOnly.r), 1);
  assert.deepEqual(attackOnly.r.at('owner').actions.oaUsedThisTurnAgainst, ['foe']);

  const allOpportunity = scene('sentinel-animal');
  allOpportunity.r.at('owner').conditions.push({ id: 'all-oa', kind: 'noOpportunityActions', sourceId: null, duration: { kind: 'saveEnds' } } as never);
  const rngBefore = allOpportunity.r.state.rngLog.length;
  moveAway(allOpportunity.r);
  assert.equal(attackCount(allOpportunity.r), 0);
  assert.equal(allOpportunity.r.state.rngLog.length, rngBefore);
});

test('command state is distinct from exhaustion, incapacity and uncertain communication', () => {
  const exhausted = scene('ranger-beast');
  exhausted.r.at('owner').actions.immediateUsedRound = exhausted.r.state.round;
  moveAway(exhausted.r);
  assert.equal(attackCount(exhausted.r), 0, 'exhaustion does not invent independence');

  const dazed = scene('sentinel-animal');
  dazed.r.at('owner').conditions.push({ id: 'dazed', kind: 'dazed', sourceId: null, duration: { kind: 'saveEnds' } } as never);
  moveAway(dazed.r);
  assert.equal(attackCount(dazed.r), 0, 'dazed does not invent independence');

  const unconscious = scene('ranger-beast', { manual: true });
  unconscious.r.at('owner').conditions.push({ id: 'unconscious', kind: 'unconscious', sourceId: null, duration: { kind: 'saveEnds' } } as never);
  moveAway(unconscious.r);
  const independent = decision(unconscious.r);
  assert.equal(independent.commandCost, undefined);

  const uncertain = scene('ranger-beast', { manual: true });
  uncertain.r.at('pet').conditions.push({ id: 'blind', kind: 'blinded', sourceId: null, duration: { kind: 'saveEnds' } } as never);
  const rngBefore = uncertain.r.state.rngLog.length;
  moveAway(uncertain.r);
  assert.equal(uncertain.r.state.pendingDecisions.some(d => d.kind === 'opportunityAttack'), false);
  assert.equal(uncertain.r.state.rngLog.length, rngBefore);
});

test('Sentinel range 20 is inclusive without LOS; range 21 is independent; owner death is not', () => {
  const wall = arena(40, 20, { blocked: ['12,3'] });
  const at20 = scene('sentinel-animal', { manual: true, ownerX: 3, battlefield: wall });
  at20.r.at('pet').pos = { x: 23, y: 3, elev: 0 };
  at20.r.at('foe').pos = { x: 24, y: 3, elev: 0 };
  moveAway(at20.r, 25);
  assert.deepEqual(decision(at20.r).commandCost, { payerId: 'owner', actionCost: 'opportunity' });

  const at21 = scene('sentinel-animal', { manual: true, ownerX: 2, battlefield: wall });
  at21.r.at('pet').pos = { x: 23, y: 3, elev: 0 };
  at21.r.at('foe').pos = { x: 24, y: 3, elev: 0 };
  moveAway(at21.r, 25);
  assert.equal(decision(at21.r).commandCost, undefined);

  const dead = scene('sentinel-animal', { manual: true });
  dead.r.at('owner').status.dead = true;
  moveAway(dead.r);
  assert.equal(dead.r.state.pendingDecisions.some(d => d.kind === 'opportunityAttack'), false);
});

test('unmarked summons and hired companions keep their existing OA behavior without owner cost', () => {
  for (const info of [{ kind: 'summon', acts: 'ownersTurn' }, { kind: 'character', acts: 'ownTurn' }] as const) {
    const generic = monster('pet', { side: 'party', controller: 'host', ownerId: 'owner', companion: info, pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 50, powers: [mba(20, '1d4')] });
    const { r } = scene('ranger-beast', { companions: [generic] });
    r.d20(10).die(4, 2);
    moveAway(r);
    assert.equal(attackCount(r), 1);
    assert.equal(r.at('owner').actions.immediateUsedRound, null);
    assert.deepEqual(r.at('owner').actions.oaUsedThisTurnAgainst, []);
  }
});

test('nested OA continuation pays the Ranger command once and exact JSON replay agrees', () => {
  const pet = companion('pet', 'ranger-beast', 5, 3, { powers: [mba(1, '1d4', { id: 'pw-pet-mba' }), reroll()] });
  const { r, setup } = scene('ranger-beast', { manual: true, companions: [pet] });
  moveAway(r);
  const oa = decision(r);
  r.d20(1);
  const first = r.do({ type: 'TakeOA', actorId: oa.forId, decisionId: oa.id });
  const rerollDecision = first.find(e => e.body.type === 'DecisionOpened' && e.body.decision.kind === 'attackRoll');
  assert.ok(rerollDecision?.body.type === 'DecisionOpened' && rerollDecision.body.decision.kind === 'attackRoll');
  assert.equal(r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'owner' && e.body.action === 'immediate').length, 1);
  r.d20(20).die(4, 2);
  r.do({ type: 'Interrupt', actorId: 'pet', decisionId: rerollDecision.body.decision.id, powerId: 'pw-companion-reroll' });
  assert.equal(attackCount(r), 1);
  assert.equal(r.log.filter(e => e.body.type === 'ActionSpent' && e.body.combatantId === 'owner' && e.body.action === 'immediate').length, 1);
  assert.equal(r.at('foe').pos.x, 7);
  replayExactly(setup, r);
});
