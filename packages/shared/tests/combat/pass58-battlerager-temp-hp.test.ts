/**
 * Pass 58 — Battlerager Vigor's revised grant is one bounded temporary-HP
 * alternative: the feature's Constitution modifier plus what this power
 * actually granted, compared with the pool the fighter already had.
 */
import { describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { cell, encounter, evs, monster, pc, power, runner, type PowerDef } from './harness.js';

const ABILITIES = { str: 18, con: 18, dex: 10, int: 10, wis: 10, cha: 10 } as const;

function battlerager() {
  return classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: ABILITIES as never });
}

/** The local source API's ID_FMP_POWER_2099 card, after sheet math supplies its attack and damage totals. */
function crushingSurge(): PowerDef {
  return compilePcPower({
    id: 'ID_FMP_POWER_2099', name: 'Crushing Surge', level: 1,
    usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
    keywords: ['Invigorating', 'Martial', 'Weapon'], className: 'Fighter', target: 'One creature',
    attackLine: 'Strength vs. AC',
    hitLine: '1[W] + Strength modifier damage. Increase damage to 2[W] + Strength modifier at 21st level.',
    missLine: null, effectLine: null, computedAttackBonus: 20, computedDamageExpression: '5', targetDefense: 'AC',
  }, { level: 1, abilities: ABILITIES, enduranceTrained: true }).def;
}

function useOnHeroTurn(r: ReturnType<typeof runner>, powerId: string, targetIds = ['orc']) {
  r.d20(...targetIds.map(() => 15));
  return r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds });
}

function nextHeroTurn(r: ReturnType<typeof runner>) {
  r.endTurn();
  r.untilTurn('hero');
}

describe('pass 58 — bounded Battlerager Vigor temporary hit points', () => {
  test('real compiled Crushing Surge stays at power Con + feature Con across repeated hits', () => {
    const surge = crushingSurge();
    assert.ok(surge.hit.some(e => e.kind === 'heal' && e.tempHp === 4 && e.who === 'self'), JSON.stringify(surge.hit));
    const r = runner(encounter({ combatants: [
      pc('hero', { abilities: ABILITIES, powers: [surge], triggers: battlerager().triggers }),
      monster('orc', { maxHp: 200 }),
    ] }));
    r.start();
    const totals: number[] = [];
    for (let i = 0; i < 4; i++) {
      useOnHeroTurn(r, surge.id);
      totals.push(r.at('hero').tempHp);
      if (i < 3) nextHeroTurn(r);
    }
    assert.deepEqual(totals, [8, 8, 8, 8]);
  });

  test('the power grant resolves before the feature bundle and a larger existing pool wins', () => {
    const surge = crushingSurge();
    const r = runner(encounter({ combatants: [
      pc('hero', { abilities: ABILITIES, tempHp: 30, powers: [surge], triggers: battlerager().triggers }),
      monster('orc'),
    ] }));
    r.start();
    const events = useOnHeroTurn(r, surge.id);
    assert.equal(r.at('hero').tempHp, 30);
    const resolved = events.findIndex(e => e.body.type === 'AttackResolved');
    const powerGrant = events.findIndex(e => e.body.type === 'TempHpGranted' && e.body.label === 'Crushing Surge');
    const vigorGrant = events.findIndex(e => e.body.type === 'TempHpGranted' && e.body.label === 'Battlerager Vigor');
    assert.ok(resolved >= 0 && powerGrant > resolved && vigorGrant > powerGrant, JSON.stringify(events.map(e => e.body)));
  });

  test('a non-Invigorating melee weapon hit grants only Con and does not accumulate', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { abilities: ABILITIES, triggers: battlerager().triggers }),
      monster('orc', { maxHp: 200 }),
    ] }));
    r.start();
    const basic = r.at('hero').powers.find(p => p.def.basic === 'melee')!.def;
    useOnHeroTurn(r, basic.id);
    nextHeroTurn(r);
    useOnHeroTurn(r, basic.id);
    assert.equal(r.at('hero').tempHp, 4);
  });

  test('a close multi-target power combines its arbitrary grant once and stays bounded across hits', () => {
    const sweep = power({
      id: 'bounded-sweep', name: 'Bounded Sweep', keywords: ['martial', 'weapon'], className: 'fighter',
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'close', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }, { kind: 'heal', tempHp: 7, who: 'self' }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { abilities: ABILITIES, powers: [sweep], triggers: battlerager().triggers }),
      monster('orc', { id: 'orc', pos: { x: 3, y: 2, elev: 0 } }),
      monster('goblin', { id: 'goblin', pos: { x: 2, y: 3, elev: 0 } }),
    ] }));
    r.start();
    const events = useOnHeroTurn(r, sweep.id, ['orc', 'goblin']);
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === 'Battlerager Vigor').length, 2);
    assert.equal(r.at('hero').tempHp, 11, '7 from the power plus 4 from the feature, once as a bounded alternative');
  });

  test('a real opportunity attack gets the bounded feature grant', () => {
    const r = runner(encounter({
      options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
      combatants: [
        monster('orc', { initiativeBonus: 20, pos: { x: 3, y: 2, elev: 0 }, powers: [] }),
        pc('hero', { abilities: ABILITIES, initiativeBonus: 10, pos: { x: 2, y: 2, elev: 0 }, triggers: battlerager().triggers }),
      ],
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'walk' });
    assert.equal(evs(events, 'OATaken').length, 1);
    assert.equal(r.at('hero').tempHp, 4);
  });

  test('a nested immediate-reaction weapon power keeps its own attack bundle', () => {
    const counter = power({
      id: 'counterblow', name: 'Counterblow', action: 'immediateReaction', usage: { kind: 'encounter' },
      keywords: ['martial', 'weapon'], className: 'fighter',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }, { kind: 'heal', tempHp: 7, who: 'self' }],
      trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateReaction', auto: true,
        label: 'Counterblow', then: { usePower: 'counterblow' } },
    });
    const club = power({
      id: 'club', name: 'Club', keywords: ['weapon'],
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
    });
    const r = runner(encounter({
      options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
      combatants: [
        monster('orc', { initiativeBonus: 20, pos: { x: 3, y: 2, elev: 0 }, powers: [club] }),
        pc('hero', { abilities: ABILITIES, initiativeBonus: 10, pos: { x: 2, y: 2, elev: 0 }, powers: [counter], triggers: battlerager().triggers }),
      ],
    }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: club.id, targetIds: ['hero'] });
    assert.equal(evs(events, 'AttackResolved').filter(e => e.attackerId === 'hero').length, 1);
    assert.equal(r.at('hero').tempHp, 11);
  });

  test('a synchronous nested attack restores the parent power temp-hp bundle', () => {
    const basic = power({
      id: 'nested-basic', name: 'Nested Basic', keywords: ['martial', 'weapon'], className: 'fighter', basic: 'melee',
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
    });
    const parent = power({
      id: 'nested-parent', name: 'Nested Parent', keywords: ['martial', 'weapon'], className: 'fighter',
      before: [{ kind: 'heal', tempHp: 7, who: 'self' }],
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [
        { kind: 'damage', damage: { flat: 1, type: [] } },
        { kind: 'usePower', power: '$mba', who: 'target' },
      ],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { abilities: ABILITIES, powers: [parent, basic], triggers: battlerager().triggers }),
      monster('orc', { maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: parent.id, targetIds: ['orc'] });
    const heroAttacks = evs(events, 'AttackResolved').filter(e => e.attackerId === 'hero');
    assert.ok(heroAttacks.some(e => e.powerId === parent.id), 'the parent attack resolves');
    assert.ok(heroAttacks.some(e => e.powerId === basic.id), 'the nested basic attack resolves');
    assert.equal(r.at('hero').tempHp, 11, 'the parent restores its 7-point record after the nested basic attack');
  });

  test('an older suspended frame without provenance metadata resumes safely', () => {
    const strike = power({
      id: 'legacy-frame-strike', name: 'Legacy Frame Strike', keywords: ['martial', 'weapon'], className: 'fighter',
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
    });
    const reroll = power({
      id: 'legacy-frame-reroll', name: 'Legacy Frame Reroll', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [], effect: [],
      trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack',
        label: 'Legacy Frame Reroll', then: { effects: [{ kind: 'rerollAttack' }] } },
    });
    const r = runner(encounter({
      options: { mode: 'delve', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false } },
      combatants: [
        pc('hero', { controller: 'host', abilities: ABILITIES, powers: [strike, reroll], triggers: battlerager().triggers }),
        monster('orc'),
      ],
    }));
    r.start();
    r.d20(1);
    const first = r.do({ type: 'UsePower', actorId: 'hero', powerId: strike.id, targetIds: ['orc'] });
    const opened = first.find(e => e.body.type === 'DecisionOpened' && e.body.decision.kind === 'attackRoll');
    assert.ok(opened?.body.type === 'DecisionOpened');
    const frame = r.state.suspended?.kind === 'attack' ? r.state.suspended.data?.frame as { powerTempHpGrants?: unknown } : null;
    assert.ok(frame);
    delete frame.powerTempHpGrants;
    const restored = runner(JSON.parse(JSON.stringify(r.state)));
    restored.d20(15);
    assert.doesNotThrow(() => restored.do({ type: 'Interrupt', actorId: 'hero', decisionId: opened.body.decision.id, powerId: reroll.id }));
    assert.equal(restored.at('hero').tempHp, 4);
  });

  test('ordinary temporary hit points still keep the higher value', () => {
    const r = runner(encounter({ combatants: [pc('hero', { tempHp: 10 }), monster('orc')] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'hero',
      effect: { kind: 'heal', tempHp: 5, who: 'target' } });
    assert.equal(r.at('hero').tempHp, 10);
  });
});
