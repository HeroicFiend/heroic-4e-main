/**
 * 0.8.351 — O-LEADERS item 3 (the D-RUNS leftovers from users' runs): Combat Leader's reach,
 * Exposing Oath, Holy Ardor (the Ardent Champion feature), Battle Rapture, Cloak of Displacement's teleport on a miss.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Combat Leader (a245fe0b-e5ef-4f2e-ae1b-2973ec75477d): "You and each ally within 10 squares who can see and hear you
 *     gain a +2 power bonus to initiative."
 *   Exposing Oath (feat, f68611eb-8478-44e4-ad08-93d598136d00): "While a creature is your oath of enmity target, your attacks
 *     ignore any resist radiant or resist necrotic the target has."
 *   Holy Ardor (Ardent Champion 11 feature, b9a41bbe-56e5-43b4-9a36-693877b630af): "Whenever you make two attack rolls
 *     because of your oath of enmity and hit the target of your attack, you score a critical hit if both dice have the same
 *     roll, except if both rolls are 1."
 *   Battle Rapture (Ardent Champion Utility 12, 66327f7d-0291-4563-a7f9-a20500572605), stance: "Until the stance ends, your
 *     attacks deal extra damage against your oath of enmity target equal to 1d10 + one-half your level. In addition, when any
 *     ally deals damage (not ongoing damage) to your oath of enmity target, you take 3d6 damage."
 *   Cloak of Displacement +2 (0bfda835-131e-457c-9096-831e330bc6c4), Daily * Teleportation, Immediate Interrupt: "Trigger: You
 *     are hit by a melee or a ranged attack. Effect: The triggering attacker must reroll the attack roll and use the second
 *     result. If the attack misses you, you can teleport 1 square."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-runs.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import type { AbilityKey, Modifier, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, monsterAttack, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 12, dex: 10, int: 10, wis: 18, cha: 12 };
const feature = (name: string, text: string, kind = 'feat') => compileFeature({ id: name, name, kind, text, level: 13 } as never, { level: 13, abilities: AB, className: 'avenger' } as never);

describe('O-LEADERS — Combat Leader: allies within 10 squares who can see and hear the warlord', () => {
  const leader: Modifier = { id: 'cf:Combat Leader:initiative', source: 'Combat Leader', applies: 'initiative', type: 'untyped', value: 2, predicate: { kind: 'always' } } as Modifier;
  const roll = (allyAt: { x: number; y: number }, allyOver: Record<string, unknown> = {}) => {
    const r = runner(encounter({ combatants: [
      pc('lord', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 3, modifiers: [leader] }),
      pc('ally', { pos: { ...allyAt, elev: 0 }, initiativeBonus: 1, ...allyOver }),
      monster('orc', { pos: { x: 14, y: 14, elev: 0 }, initiativeBonus: 0 }),
    ], battlefield: undefined }));
    const ev = r.start();
    return { bonus: evs(ev, 'InitiativeRolled').find(e => e.combatantId === 'ally')!.bonus, ev };
  };
  it('an ally 9 squares away gets +2; 11 squares away gets nothing (and the log says why)', () => {
    assert.equal(roll({ x: 10, y: 1 }).bonus, 3);
    const far = roll({ x: 12, y: 1 });
    assert.equal(far.bonus, 1);
    assert.ok(evs(far.ev, 'Note').some(n => /no Combat Leader bonus from lord/.test(n.text)));
  });
  it('a deafened ally beside the warlord gets nothing (it cannot hear)', () => {
    assert.equal(roll({ x: 2, y: 1 }, { conditions: [{ kind: 'deafened', duration: { kind: 'encounter' } }] }).bonus, 1);
  });
});

describe('O-LEADERS — Exposing Oath: attacks ignore resist radiant and necrotic on the oath target', () => {
  it('compiles to the standing flag, automated', () => {
    const c = feature('Exposing Oath', 'While a creature is your oath of enmity target, your attacks ignore any resist radiant or resist necrotic the target has.');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.features, ['designationIgnoresResist:oath:radiant,necrotic']);
  });
  const hit = (oath: boolean) => {
    const flags = feature('Exposing Oath', 'While a creature is your oath of enmity target, your attacks ignore any resist radiant or resist necrotic the target has.').features;
    const r = runner(encounter({ combatants: [
      pc('av', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, features: flags, powers: [mba(30, '10', { id: 'smite', keywords: ['radiant'], hit: [{ kind: 'damage', damage: { dice: '10', type: ['radiant'] } }] } as never)] }),
      monster('wight', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, passives: { resist: [{ type: 'radiant', value: 5 }] } } as never),
    ] }));
    r.start();
    if (oath) r.at('wight').designations.oathOf = 'av';
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'av', powerId: 'smite', targetIds: ['wight'] });
    return evs(ev, 'DamageApplied').filter(d => d.targetId === 'wight');
  };
  it('the oath target\'s resist radiant 5 does not apply; another creature\'s does', () => {
    const on = hit(true);
    assert.ok(on.every(d => d.intake.resisted === 0), JSON.stringify(on.map(d => d.intake)));
    const off = hit(false);
    assert.ok(off.some(d => d.intake.resisted > 0), JSON.stringify(off.map(d => d.intake)));
  });
});

describe('O-LEADERS — Holy Ardor: the oath\'s two dice showing the same number crit on a hit', () => {
  const HOLY = 'Whenever you make two attack rolls because of your oath of enmity and hit the target of your attack, you score a critical hit if both dice have the same roll, except if both rolls are 1.';
  it('compiles to the holyArdor flag, automated', () => {
    const c = feature('Holy Ardor', HOLY, 'pathFeature');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.features, ['holyArdor']);
  });
  const swing = (a: number, b: number, holy = true) => {
    const r = runner(encounter({ combatants: [
      pc('av', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, features: ['oathReroll', ...(holy ? ['holyArdor'] : [])], powers: [mba(10, '1d8+4', { id: 'av-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 15, fort: 15, ref: 15, will: 15 } }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'oath' }, sourceId: 'av' } as never);
    r.d20(a, b);
    const ev = r.do({ type: 'Attack', actorId: 'av', powerId: 'av-mba', targetIds: ['orc'] });
    return evs(ev, 'AttackResolved')[0].outcome;
  };
  it('7 and 7 (a hit, not a natural crit): a critical hit; 7 and 8: a hit; 1 and 1: a miss; without the feature 7 and 7 is a hit', () => {
    assert.equal(swing(7, 7), 'crit');
    assert.equal(swing(7, 8), 'hit');
    assert.match(String(swing(1, 1)), /miss/i);
    assert.equal(swing(7, 7, false), 'hit');
  });
});

describe('O-LEADERS — Battle Rapture: 1d10 + half level against the oath target; 3d6 to you when an ally damages it', () => {
  const rapture = (): PowerDef => compilePcPower({
    id: 'battle-rapture', name: 'Battle Rapture', usage: 'Daily', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Divine', 'Stance'],
    className: 'Ardent Champion', target: null, attackLine: null, hitLine: null, missLine: null, type: 'Utility', level: 12,
    effectLine: 'Until the stance ends, your attacks deal extra damage against your oath of enmity target equal to 1d10 + one-half your level. In addition, when any ally deals damage (not ongoing damage) to your oath of enmity target, you take 3d6 damage.',
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  } as unknown as PcPowerInput, { level: 13, abilities: AB } as never).def;
  it('compiles: the extra damage is 1d10 + 6 at 13th level (it was read as "1d16" and noted), the ally clause a stance trigger; nothing noted', () => {
    const def = rapture();
    assert.deepEqual(def.notAutomated ?? [], []);
    const mod = def.effect.find(e => e.kind === 'modifier') as { modifier: { dice?: string; predicate: unknown } };
    assert.equal(mod.modifier.dice, '1d10+6');
    assert.deepEqual(mod.modifier.predicate, { kind: 'target.designated', which: 'oath' });
    const grant = def.effect.find(e => e.kind === 'grantTrigger') as { trigger: { when: string; filter: unknown }; duration: string };
    assert.equal(grant.duration, 'stance');
    assert.deepEqual(grant.trigger.filter, { designated: 'oath', causeIsAlly: true, notOngoing: true });
  });
  it('in play: the fighter hits the oath target → the avenger takes 3d6; the avenger\'s own hit does not; ongoing ticks do not', () => {
    const r = runner(encounter({ combatants: [
      pc('av', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 13, maxHp: 100, powers: [rapture(), mba(30, '5', { id: 'av-mba' })] }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, powers: [mba(30, '5', { id: 'f-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.at('orc').designations.oathOf = 'av';
    r.do({ type: 'UsePower', actorId: 'av', powerId: 'battle-rapture', targetIds: ['av'] });
    r.d20(15);
    const own = r.do({ type: 'Attack', actorId: 'av', powerId: 'av-mba', targetIds: ['orc'] });
    assert.ok(!evs(own, 'DamageApplied').some(d => d.targetId === 'av'), 'his own hit costs him nothing');
    assert.ok(evs(own, 'DamageApplied').some(d => d.targetId === 'orc' && d.amount > 5), 'the 1d10 + 6 rides his hit');
    r.untilTurn('fighter');
    const hpBefore = r.at('av').hp;
    r.d20(15);
    r.die(6, 2, 3, 4);
    const ally = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    const back = evs(ally, 'DamageApplied').filter(d => d.targetId === 'av');
    assert.equal(back.length, 1, JSON.stringify(evs(ally, 'DamageApplied')));
    assert.equal(r.at('av').hp, hpBefore - 9);
  });
});

describe("O-LEADERS — Cloak of Displacement: the reroll misses → you can teleport 1 square", () => {
  const cloak = () => compileItem({ id: 'cloak', name: 'Cloak of Displacement +2', category: 'item', level: 10, slot: 'Neck', enhancement: 2, hasBuilderRules: false, fields: {
    Property: 'At the start of each encounter, you gain a +2 item bonus to AC and Reflex until an attack against either of those defenses hits you.',
    'Utility Power (Daily * Teleportation)': 'Immediate Interrupt.\rTrigger: You are hit by a melee or a ranged attack.\rEffect: The triggering attacker must reroll the attack roll and use the second result. If the attack misses you, you can teleport 1 square.',
    Enhancement: '+2 Fortitude, Reflex, and Will', 'Item Slot': 'Neck',
  } } as never, { level: 11, abilities: AB, weaponDieExpr: '1d8' } as never);
  it('compiles: the reroll interrupt with its miss half (the teleport), nothing noted', () => {
    const c = cloak();
    const p = c.powers[0].def;
    assert.deepEqual(c.powers[0].notAutomated, []);
    assert.equal(p.trigger?.interruptEffect, 'rerollAttack');
    assert.deepEqual(p.trigger?.then.onMiss, [{ kind: 'teleport', squares: 1, who: 'self' }]);
  });
  it('in play: the orc hits, the cloak makes it reroll, the reroll misses — the hero teleports 1 square away (the engine\'s square)', () => {
    const c = cloak();
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, powers: [monsterAttack('Axe', 10, 'ac', '1d8+3', { basic: 'melee', id: 'axe' })] }),
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, defenses: { ac: 20, fort: 20, ref: 20, will: 20 }, powers: [c.powers[0].def] }),
    ] }));
    r.start();
    r.d20(15, 2);
    const ev = r.do({ type: 'Attack', actorId: 'orc', powerId: 'axe', targetIds: ['hero'] });
    assert.equal(evs(ev, 'AttackResolved').at(-1)?.outcome, 'miss', JSON.stringify(evs(ev, 'AttackResolved')));
    assert.equal(evs(ev, 'Teleported').filter(t => t.combatantId === 'hero').length, 1, JSON.stringify(ev.map(e => e.body.type)));
    const at = r.at('hero').pos;
    assert.equal(Math.max(Math.abs(at.x - 5), Math.abs(at.y - 5)), 1);
  });
});
