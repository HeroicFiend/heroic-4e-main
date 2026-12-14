/**
 * 0.8.339 (the Oct 11 catch-up — a user's u2vy6CKj / Mcsi0ZwR, a user's YKkcVH3b / O9NGNzHA; ENGINE_SCHEMA 91):
 *  - Sacred Flame: the ally pick rides the branch window after it (the two windows had chased each other forever).
 *  - Sudden Bolt: "you must be wielding a crossbow" is met by the OFF hand too (Two-Fisted Shooter's hand crossbow).
 *  - Surefooted Retort: "Reduce any pull, push, or slide … by N" is reported, never a slide of the triggering enemy.
 *  - Sniper Action: "If the attack hits, you can shift 1 square" after a head the grammar did not read is noted, not a
 *    free-standing hit trigger.
 *  - Devouring Flies: the zone's "you or an ally of your choice within 5 squares of you regains 6 hit points" heals the
 *    subject named, not the enemy whose turn it is.
 *  - Unseen Shot: "You miss with a ranged attack while hidden" fires off-turn too, and "You remain hidden if you have any
 *    cover or concealment" keeps the rogue hidden when the target has it under cover or concealment.
 *  - Boots of the Mighty Charge: any at-will or encounter melee/close-burst weapon attack at the charge's end, spending
 *    the boots' daily.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.339-oct11.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, encounter, monster, pc, power, rba, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { seesCreature } from '../../src/combat/modifiers.js';
import { chargeSubstitutes } from '../../src/combat/engine/movement.js';
import { Ctx } from '../../src/combat/engine/ctx.js';

const abilities = { str: 12, con: 14, dex: 20, int: 12, wis: 18, cha: 16 };
const blank: Omit<PcPowerInput, 'id' | 'name' | 'usage'> = {
  usageRaw: null, actionType: 'Standard Action', attackType: null, rangeLine: null, keywords: [], className: null, level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
  secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
};
const card = (over: Partial<PcPowerInput> & { id: string; name: string; usage: PcPowerInput['usage'] }): PowerDef =>
  compilePcPower({ ...blank, ...over }, { level: 16, abilities, weaponDieExpr: '1d6' }).def;

const handCrossbow = (): WeaponInfo => ({ name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], reach: 1, ranged: { normal: 10, long: 20 }, properties: ['load free'], enhancement: 3, proficiency: 2 });
const dagger = (): WeaponInfo => ({ name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], reach: 1, ranged: { normal: 5, long: 10 }, properties: ['light thrown', 'off-hand'], enhancement: 2, proficiency: 3 });

describe('0.8.339 — Sacred Flame: one ally pick, one branch, done', () => {
  const sacredFlame = card({
    id: 'sf', name: 'Sacred Flame', usage: 'at-will', usageRaw: 'At-Will', attackType: 'Ranged 5', rangeLine: 'Ranged 5', keywords: ['Divine', 'Implement', 'Radiant'], className: 'Cleric',
    target: 'One creature', attackLine: 'Wisdom vs. Reflex', computedAttackBonus: 8, computedDamageExpression: '1d6+4', targetDefense: 'Reflex', type: 'Attack',
    hitLine: '1d6 + Wisdom modifier radiant damage, and one ally you can see chooses either to make a saving throw or to gain temporary hit points equal to your Charisma modifier + one–half your level.',
  });
  it('with three allies the pick opens once, the branch once, and the chosen ally gets the temporary hit points', () => {
    const r = runner(encounter({ battlefield: arena(12, 12), options: { autoPlayerReactions: false }, combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:a', powers: [sacredFlame], abilities }),
      pc('friend', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:b' }),
      pc('friend2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 9, controller: 'player:c' }),
      pc('friend3', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 8, controller: 'player:d' }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('cleric');
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: 'sf', targetIds: ['orc'] });
    const pick = r.state.pendingDecisions.find(d => d.kind === 'chooseTarget');
    assert.ok(pick && pick.kind === 'chooseTarget', 'the ally pick opens');
    r.do({ type: 'ChooseTarget', actorId: 'cleric', decisionId: pick.id, targetId: 'friend2' });
    const branch = r.state.pendingDecisions.find(d => d.kind === 'chooseEffect');
    assert.ok(branch && branch.kind === 'chooseEffect', 'then the branch window');
    r.do({ type: 'ChooseEffect', actorId: 'cleric', decisionId: branch.id, option: '1' });
    assert.equal(r.state.pendingDecisions.length, 0, 'and nothing re-opens');
    assert.ok(r.at('friend2').tempHp > 0, `friend2 has the temporary hit points (${r.at('friend2').tempHp})`);
    assert.equal(r.at('friend').tempHp, 0);
  });
});

describe('0.8.339 — Sudden Bolt beside Two-Fisted Shooter: the crossbow in the off hand meets the requirement', () => {
  const suddenBolt = card({
    id: 'bolt', name: 'Sudden Bolt', usage: 'encounter', usageRaw: 'Encounter', actionType: 'Minor Action', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', keywords: ['Martial', 'Weapon'], className: 'Rogue',
    target: 'One creature', attackLine: 'Dexterity vs. Reflex', computedAttackBonus: 20, computedDamageExpression: '2d6+10', targetDefense: 'Reflex', type: 'Attack',
    requirementLine: 'You must be wielding a crossbow.', hitLine: '2[W] + Dexterity modifier damage.',
  });
  it('a dagger in the main hand and the hand crossbow in the off hand: the card is legal', () => {
    assert.equal(suddenBolt.requires?.kind, 'self.wielding');
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [suddenBolt, rba(20)], abilities, weapon: dagger(), offHand: handCrossbow() }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('rogue');
    const check = r.check({ type: 'Attack', actorId: 'rogue', powerId: 'bolt', targetIds: ['orc'] });
    assert.equal(check.legal, true, check.reasons.join('; '));
  });
  it('no crossbow in either hand: still refused, naming the hands', () => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [suddenBolt, rba(20)], abilities, weapon: dagger() }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('rogue');
    const check = r.check({ type: 'Attack', actorId: 'rogue', powerId: 'bolt', targetIds: ['orc'] });
    assert.equal(check.legal, false);
    assert.match(check.reasons.join('; '), /crossbow/);
  });
});

describe('0.8.339 — Surefooted Retort and Sniper Action: a reduction is not a slide, an orphan rider is not a trigger', () => {
  it('Surefooted Retort slides nobody; the reduction is reported', () => {
    const def = card({
      id: 'sr', name: 'Surefooted Retort', usage: 'daily', usageRaw: 'Daily', actionType: 'Immediate Interrupt', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Rogue',
      triggerLine: 'An enemy attacks you', requirementLine: 'You must be wielding a light blade.', target: 'The triggering enemy', attackLine: 'Dexterity vs. AC', type: 'Attack',
      hitLine: '2[W] + Dexterity modifier damage.', missLine: 'Half damage.',
      effectLine: 'If the triggering attack would knock you prone or slow you, negate the condition. Reduce any pull, push, or slide from the triggering attack by a number of squares equal to your Dexterity modifier.',
    });
    assert.deepEqual(def.effect.filter(e => e.kind === 'forcedMove'), [], JSON.stringify(def.effect));
    assert.ok((def.notAutomated ?? []).some(n => /reduce any pull/i.test(n)), (def.notAutomated ?? []).join(' | '));
  });
  it('Sniper Action: the shift rider rides its unread head and fires on nothing', () => {
    const f = compileFeature({ id: 'sa', name: 'Sniper Action', kind: 'classFeature', text: 'When you spend an action point to make a ranged basic attack and you have combat advantage against the target of the attack, you can add your Sneak Attack damage even if you have already dealt Sneak Attack damage during this round. If the attack hits, you can shift 1 square.' }, { level: 16, abilities, className: 'rogue' });
    assert.deepEqual(f.triggers, []);
    assert.ok(f.lines.some(l => /rides a trigger the grammar did not read/.test(l.note ?? '')), f.lines.map(l => l.note).join(' | '));
  });
});

describe('0.8.339 — Devouring Flies: the zone heals the druid or an ally, never the enemy whose turn it is', () => {
  const flies = card({
    id: 'flies', name: 'Devouring Flies', usage: 'daily', usageRaw: 'Daily', attackType: 'Area burst 2 within 10 squares', rangeLine: 'Area burst 2 within 10 squares', keywords: ['Healing', 'Implement', 'Primal', 'Zone'], className: 'Druid',
    target: 'Each creature in burst', attackLine: 'Wisdom vs. Fortitude', computedAttackBonus: 20, computedDamageExpression: '2d6+8', targetDefense: 'Fortitude', type: 'Attack',
    hitLine: '2d6 + Wisdom modifier damage.', missLine: 'Half damage.',
    effectLine: 'The burst creates a zone of horseflies that lasts until the end of the encounter. When any enemy starts its turn within the zone, you or an ally of your choice within 5 squares of you regains 6 hit points.',
  });
  it('compiles the heal onto the named subject', () => {
    const zone = flies.effect.find(e => e.kind === 'zone');
    assert.ok(zone && zone.kind === 'zone');
    assert.deepEqual(zone.effects.onStartTurn, [{ kind: 'heal', amount: 6, who: 'oneAllyOrSelfWithin5' }]);
    assert.equal(zone.effects.filter, 'enemy');
  });
  it('an enemy starting its turn in the zone heals the wounded druid, not itself', () => {
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [flies], abilities, maxHp: 60 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start(); r.untilTurn('druid');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
    const druidBefore = r.at('druid').hp;
    const orcAfterDamage = r.at('orc').hp;
    r.d20(1);
    r.do({ type: 'Attack', actorId: 'druid', powerId: 'flies', targetIds: ['orc'], origin: { x: 6, y: 2 } });
    const orcAfterAttack = r.at('orc').hp;
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    assert.equal(r.at('druid').hp, druidBefore + 6, `the druid regains 6 (${druidBefore} → ${r.at('druid').hp})`);
    assert.equal(r.at('orc').hp, orcAfterAttack, `the orc regains nothing (${orcAfterDamage} → ${r.at('orc').hp})`);
  });
});

describe('0.8.339 — Unseen Shot: a miss while hidden keeps the rogue hidden behind cover, and fires off-turn', () => {
  const unseenShot = card({
    id: 'unseen', name: 'Unseen Shot', usage: 'at-will', usageRaw: 'At-Will', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Martial'], className: 'Rogue', type: 'Utility',
    triggerLine: 'You miss with a ranged attack while hidden', effectLine: 'You remain hidden if you have any cover or concealment. You can also shift 1 square.',
  });
  it('compiles to a miss trigger gated on being hidden, with the remain-hidden effect and the shift', () => {
    assert.equal(unseenShot.trigger?.when, 'missed');
    assert.equal(unseenShot.trigger?.filter?.whileHidden, true);
    assert.deepEqual(unseenShot.effect.map(e => e.kind), ['remainHidden', 'shift']);
  });
  it('a hidden rogue behind painted cover misses: the trigger fires, the rogue stays hidden', () => {
    const shot = rba(20, '1d6+8', { id: 'shot' });
    // Painted cover on the rogue's square and every square a 1-square shift can reach, so the shift keeps the cover too.
    const field = arena(12, 12, { cover: ['1,1', '1,2', '1,3', '2,1', '2,2', '2,3', '3,1', '3,2', '3,3'] });
    const r = runner(encounter({ battlefield: field, options: { autoPlayerReactions: true }, combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [unseenShot, shot], abilities, weapon: handCrossbow(), hidden: true }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('rogue');
    assert.equal(r.at('rogue').status.hidden, true);
    r.d20(1);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['orc'] });
    const fired = r.log.some(e => e.body.type === 'TriggerFired' && /Unseen Shot/.test(JSON.stringify(e.body)));
    assert.ok(fired, `Unseen Shot fired: ${r.log.filter(e => e.body.type === 'TriggerFired' || e.body.type === 'Note').map(e => JSON.stringify(e.body).slice(0, 120)).join(' | ')}`);
    assert.equal(r.at('rogue').status.hidden, true, 'still hidden');
    assert.equal(seesCreature(r.state.battlefield as never, r.at('orc'), r.at('rogue')), false);
  });
  it('without cover or concealment the miss reveals the rogue as before', () => {
    const shot = rba(20, '1d6+8', { id: 'shot' });
    const r = runner(encounter({ battlefield: arena(12, 12), options: { autoPlayerReactions: true }, combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [unseenShot, shot], abilities, weapon: handCrossbow(), hidden: true }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('rogue');
    r.d20(1);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['orc'] });
    assert.equal(r.at('rogue').status.hidden, false);
  });
});

describe('0.8.339 — Boots of the Mighty Charge: an encounter weapon attack at the charge end, spending the daily', () => {
  const boots = compileItem({ id: 'boots', name: 'Boots of the Mighty Charge (heroic tier)', fields: {
    Property: 'When charging, you gain a +2 item bonus to speed.',
    Power: 'Power (Daily): Free Action. Trigger: Use this power when you charge. Effect: You can use any at-will or encounter melee or close weapon attack power at the end of the charge as long as it is an attack that includes the enemy you are charging. (You are not restricted to making a melee basic attack or a bull rush.)',
    'Item Slot': 'Feet', 'Magic Item Type': 'Feet Slot Item', Level: '10',
  }, enhancement: 0, level: 10, slot: 'Feet', category: 'item', hasBuilderRules: false }, { level: 16, abilities, weaponDieExpr: '1d8', className: 'fighter' });
  const encounterSwing = power({ id: 'enc', name: 'Passing Attack', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'], kind: 'attack', area: { kind: 'melee', weapon: true, reach: 1 }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+10', type: [] } }] });
  const dailySwing = power({ id: 'dly', name: 'Villain\'s Menace', usage: { kind: 'daily' }, keywords: ['martial', 'weapon'], kind: 'attack', area: { kind: 'melee', weapon: true, reach: 1 }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '2d8+10', type: [] } }] });
  it('the item compiles to a spending charge stand-in with its daily automated', () => {
    assert.equal(boots.powers.length, 1);
    assert.deepEqual(boots.powers[0].notAutomated, []);
    assert.equal(boots.basicStandIns?.length, 1);
    assert.equal(boots.basicStandIns?.[0].spends, boots.powers[0].def.id);
    assert.equal(boots.basicStandIns?.[0].encounter, true);
  });
  it('the charge chooser lists the encounter attack, not the daily; the charge swings it and spends the boots', () => {
    const bootsPower = boots.powers[0].def;
    const standIn = { ...boots.basicStandIns![0] };
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [rba(20), encounterSwing, dailySwing, bootsPower], basicStandIns: [standIn] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start(); r.untilTurn('fighter');
    const f = r.at('fighter');
    const options = chargeSubstitutes(new Ctx(r.state, r.rng, 0), f, r.at('orc'), { x: 5, y: 2 });
    const names = options.map(o => o.label);
    assert.ok(names.includes('Passing Attack'), names.join(', '));
    assert.ok(!names.includes('Villain\'s Menace'), names.join(', '));
    r.d20(18);
    r.do({ type: 'Charge', actorId: 'fighter', targetId: 'orc', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 2 }], powerId: 'enc' });
    const inst = r.at('fighter').powers.find(p => p.def.id === bootsPower.id);
    assert.equal(inst?.expended, true, 'the boots\' daily is spent');
    assert.ok(r.log.some(e => e.body.type === 'AttackResolved' && e.body.powerId === 'enc'), 'the encounter attack was the charge attack');
    assert.ok(r.log.some(e => e.body.type === 'Note' && /Boots of the Mighty Charge/.test(e.body.text)), 'the log names the boots');
  });
  it('with the daily spent the chooser is back to the basic attack', () => {
    const bootsPower = boots.powers[0].def;
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [rba(20), encounterSwing, bootsPower], basicStandIns: [{ ...boots.basicStandIns![0] }] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start(); r.untilTurn('fighter');
    const inst = r.at('fighter').powers.find(p => p.def.id === bootsPower.id)!;
    inst.expended = true;
    const names = chargeSubstitutes(new Ctx(r.state, r.rng, 0), r.at('fighter'), r.at('orc'), { x: 5, y: 2 }).map(o => o.label);
    assert.ok(!names.includes('Passing Attack'), names.join(', '));
  });
});
