/**
 * 0.8.340 (the Oct 13 catch-up; ENGINE_SCHEMA 92):
 *  - Hide (3QUO21P5): becoming hidden needs superior cover or total concealment against the watcher (RC p.152);
 *    plain cover keeps you hidden but no longer lets you hide in the first place.
 *  - Bluff (YPUWSQke): the feint — Bluff vs passive Insight; a success makes the target grant the user combat
 *    advantage until the end of the user's next turn; once per enemy per encounter; a minor with `bluffCaMinor`.
 *  - Reaction-window augment tiers (eJAy #1/#2): Adept's Insight offers its 1d4+1 tier at 1 pp; Defensive
 *    Armor its +5; the tier is paid when the seat answers with it.
 *  - Battle Inspiration (owed): "When you heal an ally with your inspiring word" fires for the healer (`healedAlly`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.340-oct13.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { PowerDef } from '../../src/combat/types.js';
import { arena, encounter, mba, monster, pc, power, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';

const abilities = { str: 12, con: 14, dex: 20, int: 14, wis: 14, cha: 18 };
const blank: Omit<PcPowerInput, 'id' | 'name' | 'usage'> = {
  usageRaw: null, actionType: 'Standard Action', attackType: null, rangeLine: null, keywords: [], className: null, level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
  secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
};
const card = (over: Partial<PcPowerInput> & { id: string; name: string; usage: PcPowerInput['usage'] }): PowerDef =>
  compilePcPower({ ...blank, ...over }, { level: 15, abilities, weaponDieExpr: '1d8' }).def;

describe('0.8.340 — Hide: superior cover or total concealment, not plain cover', () => {
  const fight = (cover: 'cover' | 'superiorCover') => {
    const field = arena(12, 12, { [cover]: ['2,2'] } as never);
    const r = runner(encounter({ battlefield: field, combatants: [
      pc('rogue', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(20)], abilities, skills: { Stealth: 20 } }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('rogue');
    r.do({ type: 'Move', actorId: 'rogue', path: [{ x: 3, y: 2 }, { x: 2, y: 2 }] });
    return r;
  };
  it('behind plain painted cover the Hide is refused', () => {
    const r = fight('cover');
    const check = r.check({ type: 'Hide', actorId: 'rogue' });
    assert.equal(check.legal, false);
    assert.match(check.reasons.join('; '), /superior cover or total concealment/);
  });
  it('behind superior cover the Hide goes through and the rogue is hidden from the orc', () => {
    const r = fight('superiorCover');
    assert.equal(r.check({ type: 'Hide', actorId: 'rogue' }).legal, true);
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'rogue' });
    assert.equal(r.at('rogue').status.hidden, true);
  });
});

describe('0.8.340 — Bluff: the feint', () => {
  const build = (features: string[] = []) => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(20)], abilities, skills: { Bluff: 15 }, features }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, skills: { Insight: 2 } }),
    ] }));
    r.start(); r.untilTurn('rogue');
    return r;
  };
  it('a standard action by default; a success makes the target grant the user combat advantage', () => {
    const r = build();
    const check = r.check({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' });
    assert.equal(check.legal, true, check.reasons.join('; '));
    assert.equal(check.cost.action, 'standard');
    r.d20(10);
    r.do({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' });
    const granting = r.at('orc').conditions.find(c => c.kind === 'grantingAdvantage');
    assert.ok(granting, 'the orc grants advantage');
    assert.equal(granting?.data?.toId, 'rogue');
    assert.equal(r.check({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' }).legal, false, 'once per encounter per target');
  });
  it('a failed check grants nothing and still spends the attempt', () => {
    const r = build();
    r.at('orc').skills.Insight = 20; // passive Insight 30: Bluff +15 on a 1 cannot reach it
    r.d20(1);
    r.do({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' });
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'grantingAdvantage'), false);
    assert.match(r.check({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' }).reasons.join('; '), /already tried/);
  });
  it('with Deadly Bluff the feint is a minor action', () => {
    const f = compileFeature({ id: 'db', name: 'Deadly Bluff', kind: 'classFeature', text: "You can make a Bluff check to gain combat advantage against an adjacent enemy as a minor action instead of as a standard action." }, { level: 15, abilities, className: 'rogue' });
    assert.deepEqual(f.features, ['bluffCaMinor']);
    const r = build(['bluffCaMinor']);
    assert.equal(r.check({ type: 'Bluff', actorId: 'rogue', targetId: 'orc' }).cost.action, 'minor');
  });
});

describe("0.8.340 — Adept's Insight and Defensive Armor: augment tiers in the reaction window", () => {
  it("Adept's Insight compiles its 1d4+1 tier onto the trigger", () => {
    const def = card({
      id: 'ai', name: "Adept's Insight", usage: 'encounter', usageRaw: 'Encounter', actionType: 'Free Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Psionic'], className: 'ID_FMP_THEME_658', type: 'Feature',
      triggerLine: 'You or an ally in the burst makes an attack roll, saving throw, or skill check.', effectLine: 'You add 1 to the triggering roll.',
      augmentLines: [{ cost: 1, fields: { Effect: 'You instead add 1d4+1 to the triggering roll.' } }],
    });
    assert.equal(def.trigger?.then.addToRoll, 1);
    assert.deepEqual(def.trigger?.then.augments, [{ cost: 1, addToRollDice: '1d4+1' }]);
  });
  it('Defensive Armor compiles its +5 tier and the base stays +2', () => {
    const item = compileItem({ id: 'da', name: 'Defensive Armor +1', fields: { Power: 'Power (Daily • Augmentable): Immediate Interrupt. Trigger: An enemy hits you. Effect: Until the start of your next turn, you gain a +2 bonus to the defense that the triggering enemy hit. Augment 1: The bonus increases to +5.', Enhancement: '+1 AC', 'Magic Item Type': 'Armor', Armor: 'Any' }, enhancement: 1, level: 3, slot: 'armor', category: 'item', hasBuilderRules: false }, { level: 15, abilities });
    const t = item.powers[0].def.trigger!;
    assert.deepEqual(item.powers[0].notAutomated, []);
    assert.equal((t.then.effects?.[0] as { value?: number }).value, 2);
    assert.equal(t.then.augments?.[0].cost, 1);
    assert.equal((t.then.augments?.[0].effects?.[0] as { value?: number }).value, 5);
  });
  it('the window lists the tier when the owner can pay, and the answer with it spends the points and adds the dice', () => {
    const insight = card({
      id: 'ai', name: "Adept's Insight", usage: 'encounter', usageRaw: 'Encounter', actionType: 'Free Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Psionic'], className: 'ID_FMP_THEME_658', type: 'Feature',
      triggerLine: 'You or an ally in the burst makes an attack roll, saving throw, or skill check.', effectLine: 'You add 1 to the triggering roll.',
      augmentLines: [{ cost: 1, fields: { Effect: 'You instead add 1d4+1 to the triggering roll.' } }],
    });
    const basic = mba(10);
    const r = runner(encounter({ battlefield: arena(12, 12), options: { autoPlayerReactions: false }, combatants: [
      pc('adept', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:a', powers: [basic, insight], abilities, powerPoints: 4 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 25, fort: 20, ref: 20, will: 20 } }),
    ] }));
    r.start(); r.untilTurn('adept');
    r.d20(12); // 12 + 10 = 22 vs AC 25: a miss by 3 — +1 cannot make it, 1d4+1 can
    r.do({ type: 'Attack', actorId: 'adept', powerId: basic.id, targetIds: ['orc'] });
    const win = r.state.pendingDecisions.find(d => d.kind === 'attackRoll');
    assert.ok(win && win.kind === 'attackRoll', `an attack-roll window opens: ${r.state.pendingDecisions.map(d => d.kind).join(',')}`);
    const tier = win.options.find(o => o.augment === 1);
    assert.ok(tier, `the tier is offered: ${JSON.stringify(win.options)}`);
    assert.match(tier.label, /augment 1 \(1 pp\)/);
    r.die(4, 4);
    r.do({ type: 'Interrupt', actorId: 'adept', decisionId: win.id, powerId: tier.powerId, augment: 1 });
    assert.equal(r.at('adept').usage.pools?.pp, 3, 'one point paid');
    const resolved = r.log.filter(e => e.body.type === 'AttackResolved').pop()!.body;
    assert.equal(resolved.type === 'AttackResolved' && resolved.outcome, 'hit', 'the 1d4+1 (4+1) turns 22 into 27 vs AC 25');
  });
});

describe('0.8.340 — Battle Inspiration: the healer\'s event', () => {
  it('fires on an Inspiring Word heal and gives the ally the attack and speed bonuses', () => {
    const f = compileFeature({ id: 'bi', name: 'Battle Inspiration', kind: 'classFeature', text: 'When you heal an ally with your inspiring word, the ally gains a +1 power bonus to attack rolls and a +1 bonus to speed until the end of your next turn.' }, { level: 15, abilities, className: 'warlord' });
    assert.equal(f.triggers[0]?.when, 'healedAlly');
    assert.deepEqual(f.triggers[0]?.filter?.powerName, ['inspiring word']);
    const inspiringWord = power({ id: 'iw', name: 'Inspiring Word', usage: { kind: 'encounter' }, action: 'minor', kind: 'utility', keywords: ['healing', 'martial'], area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf', text: 'You or one ally in the burst' }, effect: [{ kind: 'heal', surge: true, dice: '1d6', who: 'target' }] });
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('warlord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10), inspiringWord], abilities, triggers: f.triggers }),
      pc('friend', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('warlord');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'friend', effect: { kind: 'damage', damage: { flat: 12, type: [] } } });
    r.do({ type: 'UsePower', actorId: 'warlord', powerId: 'iw', targetIds: ['friend'] });
    assert.ok(r.log.some(e => e.body.type === 'TriggerFired' && e.body.label === 'Battle Inspiration'), `fired: ${r.log.filter(e => e.body.type === 'TriggerFired').map(e => JSON.stringify(e.body)).join(' | ')}`);
    const friend = r.at('friend');
    assert.ok(friend.conditions.some(c => c.kind === 'attackBonus' || c.kind === 'modifier'), `the ally carries the bonus: ${friend.conditions.map(c => c.kind).join(',')}`);
  });
});
