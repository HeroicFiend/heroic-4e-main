/**
 * 0.8.351 — lane O-WEAPONS, item 6 (the 0.8.348 D-WEAPONS hand gaps):
 *   a. the duplicate stab card: the Start-time sibling "<Name> (melee, <off-hand>)" (heroSetup, 0.8.338) is dropped when the
 *      main card's own melee half (engine/offHandMeleeHalf.ts) already covers it; kept when the off-hand weapon cannot be
 *      attacked with beside the main one (no Off-Hand property, no feature);
 *   b. a two-handed bow plus an off-hand sword after a MID-FIGHT swap (handsAfterSwap kept the off hand only at Start);
 *   c. "You must be wielding a melee weapon in two hands" (Devastating Strike ID_FMP_POWER_563, Howling Strike, Recuperating
 *      Strike — prod text) reads the grip: a versatile weapon held in two hands (the 0.8.348 Two hands switch) counts, a
 *      versatile weapon in one hand does not, a two-handed weapon does.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-weapons-1105-hands.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter, dualWeaponArea } from '../../src/combat/setup.js';
import { view as viewFor } from '../../src/combat/view.js';
import { withoutCoveredMeleeSiblings } from '../../src/combat/engine/offHandMeleeHalf.js';
import { handsAfterSwap } from '../../src/combat/engine/commands.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };
const LONGBOW: WeaponInfo = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: ['load free'], load: 'free', twoHanded: true, enhancement: 0, reach: 1, ranged: { normal: 20, long: 40 } };
const SHORT_SWORD: WeaponInfo = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], offHand: true, enhancement: 0, reach: 1, ranged: null };
const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], versatile: true, enhancement: 0, reach: 1, ranged: null };
const GREATAXE: WeaponInfo = { name: 'Greataxe', dieExpr: '1d12', groups: ['axe'], properties: ['high crit'], twoHanded: true, enhancement: 0, reach: 1, ranged: null };
const HAND_XBOW: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], load: 'free', enhancement: 0, reach: 1, ranged: { normal: 10, long: 20 } };

function board(hero: Partial<PcSetup>, auto = true): Runner {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(24, 12),
    combatants: [pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, ...hero }), monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, powers: [] }) as MonsterSetup],
    objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

/** A "Melee or Ranged weapon" card bound to the main hand, as the seat binds it (d-weapons-1103-hands.test.ts). */
function dualCard(main: WeaponInfo, id = 'twin'): PowerDef {
  const def = compilePcPower({
    id, name: 'Nimble Strike', usage: 'At-Will', actionType: 'Standard Action', type: 'Attack', level: 1, className: 'Ranger',
    keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon', target: 'One creature',
    attackLine: 'Dexterity vs. AC', targetDefense: 'AC', computedAttackBonus: 30, computedDamageExpression: null,
    hitLine: '1[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
  } as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d10' } as never).def;
  def.dualWeapon = true;
  def.area = dualWeaponArea(main);
  if (def.attack) def.attack.kind = def.area.kind === 'ranged' ? 'ranged' : 'melee';
  return def;
}

describe('O-WEAPONS 6a — one stab card, not two', () => {
  it('crossbow + short sword: the Start-time "(melee, Short Sword)" sibling is dropped (the card\'s own melee half covers it)', () => {
    const card = dualCard(HAND_XBOW);
    const sib = { ...structuredClone(card), id: `${card.id}:melee`, name: 'Nimble Strike (melee, Short Sword)' };
    const out = withoutCoveredMeleeSiblings([card, sib], { weapon: HAND_XBOW, offHand: SHORT_SWORD, passives: { features: [] } as never });
    assert.deepEqual(out.map(p => p.id), ['twin']);
    const r = board({ weapon: HAND_XBOW, offHand: SHORT_SWORD, powers: out });
    const v = viewFor(r.state, 'party').combatants.find(c => c.id === 'hero')!.powers!.find(p => p.id === 'twin')!;
    assert.deepEqual(v.attackModes?.map(m => m.label), ['Melee (Short Sword)', 'Ranged (Hand Crossbow)'], 'the stab is the card\'s melee mode');
  });

  it('crossbow + longsword (no Off-Hand property): the sibling is kept as before', () => {
    const card = dualCard(HAND_XBOW);
    const sib = { ...structuredClone(card), id: `${card.id}:melee` };
    assert.equal(withoutCoveredMeleeSiblings([card, sib], { weapon: HAND_XBOW, offHand: LONGSWORD, passives: { features: [] } as never }).length, 2);
  });
});

describe('O-WEAPONS 6b — a two-handed bow and an off-hand sword after a mid-fight swap', () => {
  it('handsAfterSwap keeps a short sword DRAWN beside a longbow; an untouched off hand, a longsword or a greataxe as before', () => {
    assert.equal(handsAfterSwap(LONGBOW, SHORT_SWORD, null, null).offHand?.name, 'Short Sword', 'drawn now, beside the bow');
    assert.equal(handsAfterSwap(LONGBOW, SHORT_SWORD, null, SHORT_SWORD).offHand, null, 'the drawer moved the bow in and left the off hand: put away (0.8.314)');
    assert.equal(handsAfterSwap(LONGBOW, SHORT_SWORD).offHand, null, 'no previous hands given: the 0.8.314 rule');
    assert.equal(handsAfterSwap(LONGBOW, LONGSWORD, null, null).offHand, null, 'no Off-Hand property: put away');
    assert.equal(handsAfterSwap(GREATAXE, SHORT_SWORD, null, null).offHand, null, 'a two-handed melee weapon');
  });

  it('at the table: swap from longsword to longbow + short sword, then stab with the dual card\'s melee half', () => {
    const r = board({ weapon: LONGSWORD, offHand: null, powers: [dualCard(LONGSWORD)] });
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: LONGBOW, offHand: SHORT_SWORD });
    assert.equal(r.at('hero').offHand?.name, 'Short Sword', 'the off hand keeps the sword');
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'twin')!.def.area.kind, 'ranged', 'the card follows the bow');
    r.endTurn(); r.untilTurn('hero');
    r.d20(15); r.die(6, 4);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'twin', targetIds: ['orc'], options: { mode: 'melee' } } as never);
    const hit = evs(ev, 'DamageApplied').find(d => d.targetId === 'orc');
    assert.ok(hit, 'the stab lands');
    assert.equal(evs(ev, 'RollMade').some(x => /1d6/.test(x.expr)), true, 'rolled with the short sword (1d6), not the bow');
  });
});

const DEVASTATING = (): PowerDef => compilePcPower({
  id: 'dev', name: 'Devastating Strike', usage: 'Encounter', actionType: 'Standard Action', type: 'Attack', level: 1, className: 'Barbarian',
  keywords: ['Primal', 'Weapon'], attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
  computedAttackBonus: 30, computedDamageExpression: null, hitLine: '2[W] + Strength modifier damage.', missLine: null, effectLine: null,
  requirementLine: 'You must be wielding a melee weapon in two hands.',
} as unknown as PcPowerInput, { level: 1, abilities: AB, weaponDieExpr: '1d8' } as never).def;

describe('O-WEAPONS 6c — "wielding a melee weapon in two hands" reads the grip', () => {
  it('compiles to the grip predicate', () => {
    assert.deepEqual(DEVASTATING().requires, { kind: 'and', all: [{ kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'attackType', any: ['melee'] }] }, { kind: 'self.wielding', what: 'inTwoHands' }] });
  });

  const legal = (weapon: WeaponInfo, offHand: WeaponInfo | null = null) => board({ weapon, offHand, powers: [DEVASTATING()] }).check({ type: 'UsePower', actorId: 'hero', powerId: 'dev', targetIds: ['orc'] });

  it('a longsword in the two-hand grip: legal; in one hand: refused; a greataxe: legal', () => {
    assert.equal(legal({ ...LONGSWORD, grip: 'two' }).legal, true);
    const one = legal({ ...LONGSWORD, grip: 'one' });
    assert.equal(one.legal, false);
    assert.ok(one.reasons.some(x => /in two hands/.test(x)), one.reasons.join(' | '));
    assert.equal(legal(GREATAXE).legal, true);
  });

  it('the grip is lost when the other hand fills', () => {
    assert.equal(legal({ ...LONGSWORD, grip: 'two' }, SHORT_SWORD).legal, false);
  });
});
