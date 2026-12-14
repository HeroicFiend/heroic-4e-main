import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import type { PowerDef } from '../../src/combat/types.js';
import { dagger, encounter, ev, evs, monster, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

/** 0.8.330: a seat is OFFERED Sneak Attack on the hit (use it now or hold it); take it when the window opens. */
function takeSneak(r: Runner, events: EncounterEvent[]): EncounterEvent[] {
  const win = evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'attackHit' && d.options.some(o => o.label === 'Sneak Attack'));
  if (!win || win.kind !== 'attackHit') return events;
  return [...events, ...r.do({ type: 'React', actorId: win.forId, decisionId: win.id, powerId: win.options.find(o => o.label === 'Sneak Attack')!.powerId })];
}

// Retained source rows:
// Sneak Attack ID_FMP_CLASS_FEATURE_322, hash 99fe03e1fac0aff68ba94279f71d6b54980d4fd5382a276de08e03e30fe7053d:
//   "You can deal this extra damage only once per turn."
// Hunter's Quarry ID_FMP_POWER_5598, hash 1b21f1e2c84e3a9a7a54e4e9baf05886bd1fd6584fdd294efa9c834310a13c59:
//   "Once per round ... If you have dealt Hunter's Quarry damage since the start of your turn,
//    you cannot deal it again until the start of your next turn."
// Warlock's Curse ID_FMP_POWER_5597, hash 26bee7ce285d6cc49d1ac187b13a1a067cba07849cdfb5000469429cddb89dac:
//   "You can deal this extra damage only once per turn."

function daggerStrike(): PowerDef {
  return power({
    id: 'dagger-strike', name: 'Dagger Strike', action: 'standard', usage: { kind: 'atWill' },
    keywords: ['weapon'], basic: 'melee',
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
  });
}

function provokingShot(): PowerDef {
  return power({
    id: 'provoking-shot', name: 'Provoking Shot', action: 'standard', usage: { kind: 'atWill' },
    keywords: ['weapon'], basic: 'ranged',
    area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 5, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
  });
}

describe('pass64 — source timing of striker damage', () => {
  it('Sneak Attack is available once on each actor turn, including the rogue turn and a later enemy turn in one round', () => {
    const features = classFeaturesFor('rogue', 1, ['Sneak Attack']);
    const r = runner(encounter({
      combatants: [
        pc('rogue', {
          className: 'rogue', controller: 'player:u1', initiativeBonus: 20,
          pos: { x: 2, y: 2, elev: 0 }, weapon: dagger,
          powers: [daggerStrike()], triggers: features.triggers,
        }),
        monster('provoker', {
          initiativeBonus: 10, pos: { x: 3, y: 2, elev: 0 }, maxHp: 200,
          powers: [provokingShot()],
        }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'provoker', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    r.d20(15).die(6, 3, 4);
    const ownTurn = takeSneak(r, r.do({ type: 'Attack', actorId: 'rogue', powerId: 'dagger-strike', targetIds: ['provoker'] }));
    assert.equal(evs(ownTurn, 'TriggerFired').filter(e => e.label === 'Sneak Attack').length, 1);

    r.do({ type: 'SpendActionPoint', actorId: 'rogue' });
    r.d20(15);
    const sameTurn = takeSneak(r, r.do({ type: 'Attack', actorId: 'rogue', powerId: 'dagger-strike', targetIds: ['provoker'] }));
    assert.equal(evs(sameTurn, 'TriggerFired').filter(e => e.label === 'Sneak Attack').length, 0);

    r.endTurn();
    assert.equal(r.turn(), 'provoker');
    const offered = r.do({ type: 'Attack', actorId: 'provoker', powerId: 'provoking-shot', targetIds: ['rogue'] });
    const decision = ev(offered, 'DecisionOpened').decision;
    assert.equal(decision.kind, 'opportunityAttack');
    r.d20(15, 2).die(6, 5, 6);
    const enemyTurn = takeSneak(r, r.do({ type: 'TakeOA', actorId: 'rogue', decisionId: decision.id }));
    assert.equal(r.state.round, 1);
    assert.equal(evs(enemyTurn, 'TriggerFired').filter(e => e.label === 'Sneak Attack').length, 1);
  });

  it("Sneak Attack's active-turn window also refreshes at a round boundary before the rogue's turn", () => {
    const features = classFeaturesFor('rogue', 1, ['Sneak Attack']);
    const r = runner(encounter({
      combatants: [
        monster('early', { initiativeBonus: 30, pos: { x: 3, y: 2, elev: 0 }, maxHp: 200, powers: [provokingShot()] }),
        pc('rogue', {
          className: 'rogue', controller: 'player:u1', initiativeBonus: 20,
          pos: { x: 2, y: 2, elev: 0 }, weapon: dagger,
          powers: [daggerStrike()], triggers: features.triggers,
        }),
        monster('late', { initiativeBonus: 10, pos: { x: 2, y: 3, elev: 0 }, maxHp: 200, powers: [provokingShot()] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    for (const id of ['early', 'late']) {
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    }
    r.endTurn();
    r.endTurn();
    assert.equal(r.turn(), 'late');
    let offered = r.do({ type: 'Attack', actorId: 'late', powerId: 'provoking-shot', targetIds: ['rogue'] });
    let decision = ev(offered, 'DecisionOpened').decision;
    assert.equal(decision.kind, 'opportunityAttack');
    r.d20(15, 2).die(6, 3, 4);
    const lateTurn = takeSneak(r, r.do({ type: 'TakeOA', actorId: 'rogue', decisionId: decision.id }));
    assert.equal(evs(lateTurn, 'TriggerFired').filter(e => e.label === 'Sneak Attack').length, 1);

    r.endTurn();
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'early');
    offered = r.do({ type: 'Attack', actorId: 'early', powerId: 'provoking-shot', targetIds: ['rogue'] });
    decision = ev(offered, 'DecisionOpened').decision;
    assert.equal(decision.kind, 'opportunityAttack');
    r.d20(15, 2).die(6, 5, 6);
    const earlyTurn = takeSneak(r, r.do({ type: 'TakeOA', actorId: 'rogue', decisionId: decision.id }));
    assert.equal(evs(earlyTurn, 'TriggerFired').filter(e => e.label === 'Sneak Attack').length, 1);
  });

  it("Hunter's Quarry stays spent across a round boundary before the ranger's turn, then refreshes at that turn start", () => {
    const features = classFeaturesFor('ranger', 1, ["Hunter's Quarry"]);
    const quarryPower = features.powers?.find(p => p.name === "Hunter's Quarry");
    assert.ok(quarryPower);
    const r = runner(encounter({
      combatants: [
        monster('quarry', {
          initiativeBonus: 30, pos: { x: 3, y: 2, elev: 0 }, maxHp: 200,
          powers: [provokingShot()],
        }),
        pc('ranger', {
          className: 'ranger', controller: 'player:u1', initiativeBonus: 20,
          pos: { x: 2, y: 2, elev: 0 }, weapon: dagger,
          powers: [daggerStrike(), quarryPower], triggers: features.triggers,
        }),
        monster('late', { initiativeBonus: 10, pos: { x: 8, y: 2, elev: 0 }, maxHp: 200 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.endTurn();
    assert.equal(r.turn(), 'ranger');
    r.do({ type: 'UsePower', actorId: 'ranger', powerId: quarryPower.id, targetIds: ['quarry'] });
    r.d20(15).die(6, 4);
    const ownerTurn = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'dagger-strike', targetIds: ['quarry'] });
    assert.equal(evs(ownerTurn, 'DesignationDice').filter(e => e.which === 'quarry').length, 1);

    r.endTurn();
    r.endTurn();
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'quarry');
    const offered = r.do({ type: 'Attack', actorId: 'quarry', powerId: 'provoking-shot', targetIds: ['ranger'] });
    const decision = ev(offered, 'DecisionOpened').decision;
    assert.equal(decision.kind, 'opportunityAttack');
    r.d20(15, 2);
    const beforeOwnerTurn = r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: decision.id });
    assert.equal(evs(beforeOwnerTurn, 'DesignationDice').filter(e => e.which === 'quarry').length, 0);

    r.endTurn();
    assert.equal(r.turn(), 'ranger');
    r.d20(15).die(6, 6);
    const refreshed = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'dagger-strike', targetIds: ['quarry'] });
    assert.equal(evs(refreshed, 'DesignationDice').filter(e => e.which === 'quarry').length, 1);
  });

  it("Warlock's Curse is blocked on a second hit in one turn and available on a later enemy turn in the same round", () => {
    const features = classFeaturesFor('warlock', 1, ["Warlock's Curse"]);
    const cursePower = features.powers?.find(p => p.name === "Warlock's Curse");
    assert.ok(cursePower);
    const r = runner(encounter({
      combatants: [
        pc('warlock', {
          className: 'warlock', controller: 'player:u1', initiativeBonus: 20,
          pos: { x: 2, y: 2, elev: 0 }, weapon: dagger,
          powers: [daggerStrike(), cursePower], triggers: features.triggers,
        }),
        monster('provoker', {
          initiativeBonus: 10, pos: { x: 3, y: 2, elev: 0 }, maxHp: 200,
          powers: [provokingShot()],
        }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'warlock', powerId: cursePower.id, targetIds: ['provoker'] });
    r.d20(15).die(6, 4);
    const first = r.do({ type: 'Attack', actorId: 'warlock', powerId: 'dagger-strike', targetIds: ['provoker'] });
    assert.equal(evs(first, 'DesignationDice').filter(e => e.which === 'curse').length, 1);

    r.do({ type: 'SpendActionPoint', actorId: 'warlock' });
    r.d20(15);
    const sameTurn = r.do({ type: 'Attack', actorId: 'warlock', powerId: 'dagger-strike', targetIds: ['provoker'] });
    assert.equal(evs(sameTurn, 'DesignationDice').filter(e => e.which === 'curse').length, 0);

    r.endTurn();
    assert.equal(r.turn(), 'provoker');
    const offered = r.do({ type: 'Attack', actorId: 'provoker', powerId: 'provoking-shot', targetIds: ['warlock'] });
    const decision = ev(offered, 'DecisionOpened').decision;
    assert.equal(decision.kind, 'opportunityAttack');
    r.d20(15, 2).die(6, 6);
    const enemyTurn = r.do({ type: 'TakeOA', actorId: 'warlock', decisionId: decision.id });
    assert.equal(r.state.round, 1);
    assert.equal(evs(enemyTurn, 'DesignationDice').filter(e => e.which === 'curse').length, 1);
  });
});
