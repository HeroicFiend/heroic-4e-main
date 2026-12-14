/**
 * Lane E1 (after 0.8.361) — trackers PrcVm57Y ("i used oath of emnity on a creature and killed it in one shot. the
 * power didn't recover") and VI6CBicy (the oath target died in round 1; the next use was refused,
 * "Oath of Enmity is expended").
 *
 * Prod text (heroic4e.com/api/entries, read Nov 29):
 *  - ID_FMP_POWER_3069 Oath of Enmity: Effect "… This effect lasts until the end of the encounter or until the target drops
 *    to 0 hit points, at which point you regain the use of this power." — the designation table owns the line and never
 *    read the refund.
 *  - ID_INTERNAL_POWER_BLADE_GUIDE_(AUGMENT_1): Special "If the target drops to 0 hit points during this encounter, you
 *    regain the use of this power." — a Special line is read only for usage rules and moves; it was noted.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-oath-regain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, minion, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';

const AB = { str: 18, con: 12, dex: 12, int: 10, wis: 18, cha: 12 };
const OATH_EFFECT = 'When you make a melee attack against the target and the target is the only enemy adjacent to you, you make two attack rolls and use either result. This effect lasts until the end of the encounter or until the target drops to 0 hit points, at which point you regain the use of this power.\rIf another effect lets you roll twice and use the higher result when making an attack roll, this power has no effect on that attack. If an effect forces you to roll twice and use the lower result when making an attack roll, this power has no effect on that attack either.\rIf an effect lets you reroll an attack roll and you rolled twice because of this power, you reroll both dice.';

function card(name: string, over: Partial<PcPowerInput>): PcPowerInput {
  return {
    id: `ID_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`, name, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Minor Action',
    attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Divine'], className: 'Avenger', level: 1,
    target: 'One enemy you can see in burst', attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
    specialLine: null, requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: 'Utility', ...over,
  } as PcPowerInput;
}
const compile = (p: PcPowerInput) => compilePcPower(p, { level: 3, abilities: AB } as never);
const OATH = compile(card('Oath of Enmity', { id: 'ID_FMP_POWER_3069', usage: 'Utility', usageRaw: 'Encounter (Special)', effectLine: OATH_EFFECT }));
const BLADE_GUIDE_1 = compile(card('Blade Guide (Augment 1)', {
  className: 'Eternal Blade', keywords: ['Augmentable', 'Psionic'], target: 'The enemy nearest to you in burst',
  effectLine: "Until the end of the encounter, you gain a +2 bonus to opportunity attack rolls against the target, and it grants combat advantage to you while you're the only creature adjacent to it.",
  specialLine: 'If the target drops to 0 hit points during this encounter, you regain the use of this power.',
}));

function table(p: PowerDef, foes: 'minions' | 'brutes' = 'brutes'): Runner {
  const foe = foes === 'minions' ? minion : monster;
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Venger', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 40, powers: [p, mba(40, '1d8+100', { id: 'mba-h' })] }),
    pc('ally', { name: 'Ally', pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(40, '1d8+100', { id: 'mba-a' })] }),
    foe('orc', { name: 'Orc', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
    foe('gob', { name: 'Goblin', pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
  ] }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}
const inst = (r: Runner, id: string) => r.at('hero').powers.find(x => x.def.id === id)!;

describe('E1 — a card regained when its target drops (compiled)', () => {
  it('Oath of Enmity: the oath, then the drop trigger that hands the card back — nothing noted about the refund', () => {
    const fx = OATH.def.effect;
    assert.deepEqual(fx[0], { kind: 'designate', which: 'oath', who: 'target' });
    const g = fx.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.ok(g, 'a granted drop trigger');
    assert.equal(g.duration, 'encounter');
    assert.equal(g.trigger.when, 'drops');
    assert.deepEqual(g.trigger.filter, { onlySubject: 'target' });
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'regainPower', which: 'this', who: 'self' }]);
    assert.ok(!OATH.notAutomated.some(n => /regain/i.test(n)), OATH.notAutomated.join(' | '));
  });

  it("Blade Guide's augment 1 Special line: the same refund, and the sentence is no longer noted", () => {
    assert.ok(BLADE_GUIDE_1.def.effect.some(e => e.kind === 'grantTrigger' && e.trigger.when === 'drops'));
    assert.ok(!BLADE_GUIDE_1.notAutomated.some(n => /regain the use/i.test(n)), BLADE_GUIDE_1.notAutomated.join(' | '));
  });

  it('a card that prints no such sentence gains nothing', () => {
    const plain = compile(card("Hunter's Quarry", { className: 'Ranger', effectLine: 'You designate the target as your quarry.' }));
    assert.ok(!plain.def.effect.some(e => e.kind === 'grantTrigger'));
  });
});

describe('E1 — a card regained when its target drops (in play)', () => {
  it('the oath, then the attack that kills its target in the same turn: Oath of Enmity is back', () => {
    const r = table(OATH.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: OATH.def.id, targetIds: ['orc'] });
    assert.equal(inst(r, OATH.def.id).expended, true, 'spent on the use');
    r.d20(18);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(inst(r, OATH.def.id).expended, false, 'regained on the drop');
    assert.ok(evs(events, 'PowerRecharged').some(e => e.powerId === OATH.def.id && e.reason === 'regained'));
  });

  it('the same with a minion target (a user\'s run: the oath target was a minion)', () => {
    const r = table(OATH.def, 'minions');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: OATH.def.id, targetIds: ['orc'] });
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(inst(r, OATH.def.id).expended, false);
  });

  it('an ally kills the oath target on its own turn: the avenger regains the oath, and can swear it again', () => {
    const r = table(OATH.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: OATH.def.id, targetIds: ['gob'] });
    r.endTurn(); r.untilTurn('ally');
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['gob'] });
    assert.equal(r.at('gob').status.dead, true);
    assert.equal(inst(r, OATH.def.id).expended, false);
    r.endTurn(); r.untilTurn('hero');
    const again = r.do({ type: 'UsePower', actorId: 'hero', powerId: OATH.def.id, targetIds: ['orc'] });
    assert.equal(evs(again, 'CommandRejected').length, 0);
    assert.equal(r.at('orc').designations.oathOf, 'hero');
  });

  it('another creature dropping does not give the oath back', () => {
    const r = table(OATH.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: OATH.def.id, targetIds: ['gob'] });
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(inst(r, OATH.def.id).expended, true);
  });

  it('Blade Guide (augment 1): the nearest enemy drops, the card is back', () => {
    const r = table(BLADE_GUIDE_1.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BLADE_GUIDE_1.def.id, targetIds: ['orc'] });
    assert.equal(inst(r, BLADE_GUIDE_1.def.id).expended, true);
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
    assert.equal(inst(r, BLADE_GUIDE_1.def.id).expended, false);
  });
});
