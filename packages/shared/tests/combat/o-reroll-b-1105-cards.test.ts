/**
 * 0.8.351 (lane O-REROLL-B) — the damage-dice reroll cards, each compiled from its prod text (heroic4e.com/api/entries,
 * read 2026-11-05) and played through the engine: Luckbender Gloves, the Raven Queen's Shroud, Silver Exorcism, Brutal
 * Arrows, Sure Shot, Vengeance's End, Unleash Devastation, Axe Expertise, Executioner of Undeath, Power of Xaos, Favored
 * Fortune (an ally's damage roll), Demonic Bargain and Damage Gambit (their prices), Unintended Feint (combat advantage).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-b-1105-cards.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ev, evs, mba, noEv } from './harness.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import type { Effect, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { ABIL, card, feature } from './o-reroll-a-1105-fixtures.js';
import { dealt, swing, table } from './o-reroll-b-1105-fixtures.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;
const spec = (t: TriggerDef | undefined): Spec | undefined => t?.then.effects?.find((e): e is Spec => e.kind === 'rerollDamage');
const fired = (events: ReturnType<typeof swing>, label: string): boolean => evs(events, 'TriggerFired').some(t => t.label === label);

export const PROD = {
  luckbender: "Power (Encounter): Free Action. Use this power after you make a damage roll for a melee weapon attack. Reroll one damage die, using the second result even if it's lower.",
  shroud: "Power (Encounter): Minor Action. Choose a target within 10 squares of you. That target gains the mark of the Raven Queen until the end of the encounter. On your turn, you can reroll the result of one damage die against that target. This reroll does not alter the damage for other targets hit by an area or close attack. Power (Daily • Teleportation): Minor Action. You teleport adjacent to the target that bears the mark of the Raven Queen.",
  silver: 'When you attack a demon, a devil, a shapechanger, or an undead using a fire or radiant power, you can reroll any damage die roll of 1 or 2.',
  brutalArrows: "When you spend an action point to make a ranged or an area attack, you can reroll any of the attack's damage dice that come up as a 1 or a 2. You keep rerolling a die until you get a number other than 1 or 2.",
  sureShotHit: '3[W] + Dexterity modifier damage. You can reroll each damage die once but must use the second result.',
  vengeanceHit: '5[W] + Strength modifier radiant damage. Reroll all of these damage dice that roll a 1 or a 2, and continue rerolling until you roll higher than 2 on all the dice.',
  unleash: { trigger: 'You roll damage for an arcane attack power and dislike the result.', effect: 'You reroll as many of the damage dice as you like, but you must use the second result.' },
  axe: 'You gain a +1 feat bonus to weapon attack rolls you make with an axe. This bonus increases to +2 at 11th level and +3 at 21st level. Also, when rolling damage for a weapon attack you make with an axe, you can reroll one damage die that results in a 1, but you must use the second result.',
  executioner: 'Whenever you make a weapon attack using an axe or a heavy blade against an undead creature, you can reroll any damage die but must use the second result.',
  xaos: 'When you deal damage with a cold, fire, lightning, thunder, or elemental attack, reroll any damage die that results in 1 until you get a 2 or higher.',
  favored: { trigger: 'You or an ally within 5 squares of you makes a damage roll', effect: 'The target rerolls the damage roll and can use either result.' },
  demonic: { trigger: 'You roll damage and dislike the result.', effect: 'You reroll the damage and must use the second result. You then take psychic damage equal to twice your level.' },
  gambit: { trigger: 'You make a damage roll.', effect: "Reroll the damage roll, and use the new result. If the new result is higher than the triggering damage roll's result, you deal extra damage equal to your Charisma modifier. If the new result is lower, you take psychic damage equal to your Charisma modifier." },
  feint: { trigger: 'An ally within 5 squares of you misses with an attack', effect: 'The target can reroll the attack and has combat advantage for it.' },
};

function item(name: string, power: string): PowerDef[] {
  const c = compileItem({ id: name, name, fields: { Power: power }, enhancement: 0, level: 6, slot: 'Hands', category: 'item', hasBuilderRules: false } as never, { level: 6, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return c.powers.map(p => p.def ?? p) as PowerDef[];
}

describe('O-REROLL-B — partial dice cards compile from prod text', () => {
  it('Luckbender Gloves: the item power answers a melee weapon damage roll — one die, the second result', () => {
    const [p] = item('Luckbender Gloves', PROD.luckbender);
    assert.equal(p.trigger?.when, 'hit');
    assert.deepEqual(p.trigger?.filter, { attackKind: ['melee'], weaponOnly: true });
    assert.deepEqual(spec(p.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'one' });
  });
  it('Silver Exorcism, Brutal Arrows, Axe Expertise, Executioner of Undeath, Power of Xaos: automatic no-action hit triggers with their scope', () => {
    const silver = feature('Silver Exorcism', PROD.silver);
    assert.equal(silver.verdict, 'automated');
    assert.deepEqual(silver.triggers[0].filter, { otherIs: { kind: 'target.creatureType', any: ['demon', 'devil', 'shapechanger', 'undead'] }, keyword: ['fire', 'radiant'] });
    assert.deepEqual(spec(silver.triggers[0]), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 });
    const arrows = feature('Brutal Arrows', PROD.brutalArrows);
    assert.equal(arrows.verdict, 'automated');
    assert.deepEqual(arrows.triggers[0].filter, { apAttack: true, attackKind: ['ranged', 'area'] });
    assert.deepEqual(spec(arrows.triggers[0]), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2, until: true });
    const axe = feature('Axe Expertise', PROD.axe, 'feat');
    assert.deepEqual(spec(axe.triggers.find(t => spec(t))), { kind: 'rerollDamage', keep: 'second', dice: 'one', atMost: 1 });
    assert.deepEqual(axe.triggers.find(t => spec(t))?.filter, { weaponOnly: true, weaponGroups: ['axe'] });
    const exe = feature('Executioner of Undeath', PROD.executioner, 'feat');
    assert.deepEqual(exe.triggers[0].filter, { weaponOnly: true, weaponGroups: ['axe', 'heavy blade'], otherIs: { kind: 'target.creatureType', any: ['undead'] } });
    assert.deepEqual(spec(exe.triggers[0]), { kind: 'rerollDamage', keep: 'second', dice: 'each' });
    const xaos = feature('Power of Xaos', PROD.xaos);
    assert.deepEqual(xaos.triggers[0].filter, { keyword: ['cold', 'fire', 'lightning', 'thunder', 'elemental'] });
    assert.deepEqual(spec(xaos.triggers[0]), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 1, until: true });
    for (const t of [silver, arrows, exe, xaos].map(f => f.triggers[0])) { assert.equal(t.actionCost, 'none'); assert.equal(t.auto, true); }
  });
  it('Sure Shot and Vengeance\'s End: the power\'s own Hit line carries the reroll', () => {
    const sure = card({ name: 'Sure Shot', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: PROD.sureShotHit, usage: 'Daily' });
    assert.deepEqual(sure.def.hit.find(e => e.kind === 'rerollDamage'), { kind: 'rerollDamage', keep: 'second', dice: 'each' });
    assert.deepEqual(sure.notes.filter(n => /reroll/i.test(n)), [], 'no reroll note (the fixture has no computed attack bonus)');
    const ve = card({ name: "Vengeance's End", attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', hitLine: PROD.vengeanceHit, usage: 'Daily' });
    assert.deepEqual(ve.def.hit.find(e => e.kind === 'rerollDamage'), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2, until: true });
  });
  it('Unleash Devastation: "for an arcane attack power" scopes the head; any of the dice', () => {
    const u = card({ name: 'Unleash Devastation', actionType: 'No Action', triggerLine: PROD.unleash.trigger, effectLine: PROD.unleash.effect, usage: 'Daily', type: 'Utility' });
    assert.equal(u.def.trigger?.when, 'hit');
    assert.deepEqual(u.def.trigger?.filter, { keyword: ['arcane'] });
    assert.deepEqual(spec(u.def.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'each' });
    assert.deepEqual(u.notes, []);
  });
});

describe('O-REROLL-B — the cards played', () => {
  it('Luckbender Gloves (brain): a 1 on the d6 is rolled again', () => {
    const [gloves] = item('Luckbender Gloves', PROD.luckbender);
    const r = table({ hero: { controller: 'brain', powers: [mba(7, '2d6+4'), gloves] } });
    r.d20(15).die(6, 1, 5, 4);
    const events = swing(r);
    assert.ok(fired(events, gloves.trigger!.label));
    assert.equal(dealt(events), 4 + 5 + 4);
  });

  it('the Raven Queen\'s Shroud: the use marks the target; on the user\'s turn its hits against that target reroll one die', () => {
    const [shroud] = item("The Raven Queen's Shroud", PROD.shroud);
    const pick = shroud.effect.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose');
    const grant = pick?.then.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
    assert.ok(grant, 'a grant for the encounter, inside the pick ("that target" = the creature chosen)');
    assert.equal(grant!.duration, 'encounter');
    assert.deepEqual(grant!.trigger.filter, { onlyOther: 'target', ownTurn: true });
    // A seat picks the orc (a brain takes the first creature in range).
    const r = table({ orcs: 2, seats: true, hero: { powers: [mba(7, '2d6+4'), shroud] } });
    const used = r.do({ type: 'UsePower', actorId: 'hero', powerId: shroud.id });
    const dec = ev(used, 'DecisionOpened').decision;
    assert.equal(dec.kind, 'chooseTarget');
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: dec.id, targetId: 'orc' });
    assert.ok(r.at('hero').conditions.some(c => !!c.data?.grant), 'the user holds the grant');
    r.d20(15).die(6, 1, 6);
    const hitWin = ev(swing(r), 'DecisionOpened').decision;
    assert.deepEqual(hitWin.options[0].answer, { rerollDamage: 'second', rerollDice: 'one' });
    r.die(6, 5);
    assert.equal(dealt(r.do({ type: 'React', actorId: 'hero', decisionId: hitWin.id, powerId: hitWin.options[0].powerId })), 5 + 6 + 4, 'the 1 against the marked orc is rerolled');
    r.endTurn(); r.untilTurn('hero');
    r.d20(15).die(6, 1, 6);
    const other = swing(r, 'hero', ['orc2']);
    noEv(other, 'DecisionOpened');
    assert.equal(dealt(other, 'orc2'), 1 + 6 + 4, 'not against another creature');
  });

  it('Silver Exorcism: a radiant power against an undead rerolls the 1s and 2s once; against a living orc nothing', () => {
    const silver = feature('Silver Exorcism', PROD.silver);
    const radiant = mba(7, '2d6+4', { keywords: ['weapon', 'radiant'] });
    const r = table({ hero: { powers: [radiant], triggers: silver.triggers } });
    r.at('orc').creatureType = ['undead'];
    r.d20(15).die(6, 2, 5, 6);
    assert.equal(dealt(swing(r)), 6 + 5 + 4);
    const plain = table({ hero: { powers: [radiant], triggers: silver.triggers } });
    plain.d20(15).die(6, 2, 5);
    assert.equal(dealt(swing(plain)), 2 + 5 + 4);
  });

  it('Sure Shot: the dice under their average are rolled again, the second result kept', () => {
    const sure = card({ name: 'Sure Shot', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: PROD.sureShotHit, usage: 'Daily' }, 1);
    const r = table({ hero: { powers: [sure.def] } });
    r.d20(19).die(8, 1, 8, 2, 3, 6);
    const events = swing(r);
    // 3d8 (longsword) + the hero's Dex 13 (+1): 1, 8, 2 → the 1 and the 2 rerolled: 3, 6 → 3 + 8 + 6 + 1.
    assert.equal(dealt(events), 3 + 8 + 6 + 1);
  });

  it('Favored Fortune: the ally\'s immediate interrupt rerolls the hero\'s damage roll, keeping the better', () => {
    const ff = card({ name: 'Favored Fortune', actionType: 'Immediate Interrupt', attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering character in burst', triggerLine: PROD.favored.trigger, effectLine: PROD.favored.effect, usage: 'Encounter', type: 'Utility' }, 12);
    assert.equal(ff.def.trigger?.when, 'hit');
    assert.deepEqual(ff.def.trigger?.filter, { rollBy: 'selfOrAlly', range: 5 });
    assert.deepEqual(ff.notes, []);
    const r = table({ ally: { controller: 'brain', powers: [mba(7, '1d8+2'), ff.def] } });
    r.d20(15).die(6, 1, 2, 6, 5);
    const events = swing(r);
    assert.ok(fired(events, ff.def.trigger!.label), 'the ally answers');
    assert.equal(dealt(events), 6 + 5 + 4);
    assert.ok(r.at('ally').actions.immediateUsedThisRound || r.at('ally').powers.find(x => x.def.id === ff.def.id)?.expended, 'paid for');
  });

  it('Demonic Bargain: the reroll is made and the user takes twice its level in psychic damage', () => {
    const db = card({ name: 'Demonic Bargain', actionType: 'Free Action', triggerLine: PROD.demonic.trigger, effectLine: PROD.demonic.effect, usage: 'Encounter', type: 'Utility' }, 6);
    assert.deepEqual(db.notes, []);
    assert.deepEqual(db.def.trigger?.then.effects?.find(e => e.kind === 'damage'), { kind: 'damage', who: 'self', damage: { flat: 12, type: ['psychic'] } });
    const r = table({ hero: { controller: 'brain', powers: [mba(7, '2d6+4'), db.def] } });
    const hp = r.at('hero').hp;
    r.d20(15).die(6, 1, 1, 6, 4);
    const events = swing(r);
    assert.equal(dealt(events), 6 + 4 + 4);
    assert.equal(r.at('hero').hp, hp - 12);
  });

  it('Damage Gambit: the higher/lower clauses are read into the reroll', () => {
    const g = card({ name: 'Damage Gambit', actionType: 'Free Action', triggerLine: PROD.gambit.trigger, effectLine: PROD.gambit.effect, usage: 'Encounter', type: 'Utility' }, 16);
    assert.deepEqual(g.notes, []);
    assert.deepEqual(spec(g.def.trigger), { kind: 'rerollDamage', keep: 'second', gambit: { ability: 'cha', type: 'psychic' } });
  });

  it('Unintended Feint: the ally\'s reroll is made with combat advantage (+2 when the roll had none)', () => {
    const uf = card({ name: 'Unintended Feint', actionType: 'Immediate Reaction', attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering ally in burst', triggerLine: PROD.feint.trigger, effectLine: PROD.feint.effect, usage: 'Daily', type: 'Utility' }, 10);
    assert.deepEqual(uf.notes, []);
    const rr = uf.def.trigger?.then.effects?.find(e => e.kind === 'rerollAttack');
    assert.deepEqual(rr, { kind: 'rerollAttack', combatAdvantage: true });
    const r = table({ ally: { controller: 'brain', powers: [mba(7, '1d8+2'), uf.def] } });
    // The hero's +7 vs AC 17: a 3 misses; the reroll 8 + 7 + 2 (combat advantage) = 17 hits — without the +2 it would miss.
    r.d20(3, 8).die(6, 3, 3);
    const events = swing(r);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
  });
});

