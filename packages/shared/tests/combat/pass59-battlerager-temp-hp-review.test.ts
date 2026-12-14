/**
 * Independent pass59 review of the frozen Battlerager repair.
 * Source pins: ID_FMP_CLASS_FEATURE_1028 (source hash 837d7d98…), hybrid
 * ID_FMP_CLASS_FEATURE_2170 (19352322…), and Invigorating control
 * ID_FMP_POWER_2099 (661af08c…). The feature's combined grant is Con plus
 * temporary HP normally granted by the power, after the attack resolves.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createEncounter } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import type { EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { arena, monster, pc, power, runner } from './harness.js';

const ABILITIES = { str: 18, con: 18, dex: 10, int: 10, wis: 10, cha: 10 } as const;

function vigor() {
  return classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: ABILITIES as never });
}

function replay(setup: EncounterSetup, r: ReturnType<typeof runner>) {
  const result = replayEvents(structuredClone(setup), JSON.parse(JSON.stringify(r.log)), JSON.parse(JSON.stringify(r.state.rngLog)));
  assert.deepEqual(result.rejected, []);
  assert.equal(result.rolls.used, result.rolls.recorded);
  assert.deepEqual(result.state, r.state);
}

function preGrantPower(): PowerDef {
  return power({
    id: 'pre-grant-strike', name: 'Pre-grant Strike', keywords: ['martial', 'weapon'], className: 'fighter',
    before: [{ kind: 'heal', tempHp: 7, who: 'self' }],
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
  });
}

function rerollWindow(): PowerDef {
  return power({
    id: 'review-reroll', name: 'Review Reroll', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [], effect: [],
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack',
      label: 'Review Reroll', then: { effects: [{ kind: 'rerollAttack' }] } },
  });
}

function preGrantScene(paused: boolean) {
  const strike = preGrantPower();
  const d = vigor();
  const setup: EncounterSetup = {
    seed: 59, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoPlayerReactions: !paused, autoRolls: { initiative: false } },
    combatants: [
      pc('hero', { controller: 'host', abilities: ABILITIES, initiativeBonus: 10,
        powers: paused ? [strike, rerollWindow()] : [strike], triggers: d.triggers }),
      monster('orc', { initiativeBonus: 0, maxHp: 100 }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { setup, r, strike };
}

test('a supported attack-roll pause preserves the power grant used by the post-resolution Vigor bundle', () => {
  const direct = preGrantScene(false);
  direct.r.d20(15);
  direct.r.do({ type: 'UsePower', actorId: 'hero', powerId: direct.strike.id, targetIds: ['orc'] });
  assert.equal(direct.r.at('hero').tempHp, 11, 'without a command boundary, power 7 plus Constitution 4 is one alternative');

  const paused = preGrantScene(true);
  paused.r.d20(1);
  const first = paused.r.do({ type: 'UsePower', actorId: 'hero', powerId: paused.strike.id, targetIds: ['orc'] });
  const opened = first.find(e => e.body.type === 'DecisionOpened' && e.body.decision.kind === 'attackRoll');
  assert.ok(opened?.body.type === 'DecisionOpened', JSON.stringify(first.map(e => e.body)));
  assert.equal(paused.r.at('hero').tempHp, 7, 'the power-owned pre-attack grant has landed before the pause');
  assert.equal(paused.r.state.suspended?.kind, 'attack');
  paused.r.d20(15);
  paused.r.do({ type: 'Interrupt', actorId: 'hero', decisionId: opened.body.decision.id, powerId: 'review-reroll' });
  assert.equal(paused.r.at('hero').tempHp, 11, 'resumption must retain the same power grant for Vigor');
  assert.equal(paused.r.state.suspended, null);
  replay(paused.setup, paused.r);
});

test('temporary HP from an unrelated hit trigger is not owned by the attack power or added to Vigor', () => {
  const d = vigor();
  const other: TriggerDef = { when: 'hit', who: 'self', filter: { attackKind: ['melee'], weaponOnly: true },
    actionCost: 'none', auto: true, label: 'Unrelated resolve',
    then: { effects: [{ kind: 'heal', tempHp: 7, who: 'self' }] } };
  const strike = power({ id: 'plain-strike', name: 'Plain Strike', keywords: ['martial', 'weapon'], className: 'fighter',
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] });
  const setup: EncounterSetup = { seed: 59, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { initiative: false } }, combatants: [
    pc('hero', { abilities: ABILITIES, initiativeBonus: 10, powers: [strike], triggers: [other, ...(d.triggers ?? [])] }),
    monster('orc', { initiativeBonus: 0, maxHp: 100 }),
  ] };
  const r = runner(createEncounter(structuredClone(setup))); r.start(); r.d20(15);
  r.do({ type: 'UsePower', actorId: 'hero', powerId: strike.id, targetIds: ['orc'] });
  assert.equal(r.at('hero').tempHp, 7, 'unrelated 7 and Vigor 4 obey normal keep-higher semantics');
  replay(setup, r);
});

test('an all-miss multi-target Invigorating power grants Constitution once per use and never accumulates', () => {
  const d = vigor();
  const sweep = power({ id: 'miss-sweep', name: 'Miss Sweep', keywords: ['invigorating', 'martial', 'weapon'], className: 'fighter',
    area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 0, kind: 'close', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] });
  const setup: EncounterSetup = { seed: 59, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { initiative: false } }, combatants: [
    pc('hero', { abilities: ABILITIES, initiativeBonus: 10, tempHp: 9, powers: [sweep], triggers: d.triggers }),
    monster('orc', { id: 'orc', initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, maxHp: 100 }),
    monster('goblin', { id: 'goblin', initiativeBonus: -1, pos: { x: 2, y: 3, elev: 0 }, maxHp: 100 }),
  ] };
  const r = runner(createEncounter(structuredClone(setup))); r.start();
  for (let use = 0; use < 2; use++) {
    r.d20(1, 1);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: sweep.id, targetIds: ['orc', 'goblin'] });
    assert.equal(events.filter(e => e.body.type === 'TriggerFired' && e.body.when === 'missedAll').length, 1);
    assert.equal(r.at('hero').tempHp, 9);
    if (use === 0) { r.endTurn(); r.untilTurn('hero'); }
  }
  replay(setup, r);
});
