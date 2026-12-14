/**
 * 0.8.365 (lane R2 — EWw0opTa, the sentence kinds lane R found the delve grammar misreads).
 *
 * PRINTED TEXT (local compendium, 2026-12-06)
 *   Word of Exchange (Runepriest Attack 1), Rune of Destruction: "Before the end of your next turn, the next attack against
 *     the target from one of your allies deals extra damage to the target equal to your Wisdom modifier, and the ally gains
 *     temporary hit points equal to your Wisdom modifier."
 *   Uncanny Aim's family / lane R's own case: "Your next attack against the target before the end of your next turn gains a
 *     +2 bonus to the attack roll."
 *   Fortifying Smite, Hit: "3[W] + Charisma modifier damage. Until the end of your next turn, you gain a power bonus to AC
 *     equal to your Wisdom modifier."
 *   Moment of Glory, Effect: "You and each ally in the blast gain resist 5 to all damage until the end of your next turn."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r2-next-attack-riders-1206.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText } from '../../src/combat/effectText.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, mba, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 10, int: 10, wis: 18, cha: 12 }; // Wis +4

describe('0.8.365 R2 — the next attack against the target from one of your allies', () => {
  const text = 'Before the end of your next turn, the next attack against the target from one of your allies deals extra damage to the target equal to your Wisdom modifier, and the ally gains temporary hit points equal to your Wisdom modifier.';
  it('is a grant carried on the target, spent by an ally\'s next hit, the temporary hit points for that ally', () => {
    const r = parseEffectText(text, { who: 'hit', sourceLabel: 'Word of Exchange' });
    assert.deepEqual(r.notAutomated, []);
    assert.equal(r.effects.length, 1, JSON.stringify(r.effects));
    const g = r.effects[0] as Extract<PowerDef['effect'][number], { kind: 'grantTrigger' }>;
    assert.equal(g.kind, 'grantTrigger');
    assert.equal(g.duration, 'eont');
    assert.equal(g.trigger.when, 'allyHits');
    assert.deepEqual(g.trigger.filter, { onlyOther: 'target', oncePerEncounter: true });
    assert.deepEqual(g.trigger.then.effects!.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'target'], ['heal', 'triggeringAlly']]);
  });

  it('in the delve: the ally\'s next hit deals the runepriest\'s Wisdom modifier more and the ally gains as many temporary hit points, once', () => {
    const word = compilePcPower({
      id: 'word-of-exchange', name: 'Word of Exchange', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['Divine', 'Runic', 'Weapon'], className: 'Runepriest', target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: `1[W] + Strength modifier damage. ${text}`, missLine: null, effectLine: null,
      computedAttackBonus: 6, computedDamageExpression: '1d8+3', targetDefense: 'AC', type: 'Attack', level: 1,
    } as PcPowerInput, { level: 1, abilities: AB } as never).def;
    const setup = {
      seed: 3651, battlefield: arena(12, 12), objects: [],
      combatants: [
        pc('rune', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, className: 'runepriest', abilities: AB, powers: [word] }),
        pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, powers: [mba(8, '1d8+4', { id: 'fighter-mba' })] }),
        monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ] as Array<PcSetup | MonsterSetup>,
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    } as EncounterSetup;
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'rune', powerId: word.id, targetIds: ['orc'] });
    r.untilTurn('fighter');
    r.d20(18);
    const first = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    const extra = evs(first, 'DamageApplied').filter(d => d.sourceId === 'rune');
    assert.equal(extra.length, 1, JSON.stringify(evs(first, 'DamageApplied')));
    assert.equal(extra[0].amount, 4);
    assert.equal(r.state.combatants.fighter.tempHp, 4);
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(18);
    const second = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.equal(evs(second, 'DamageApplied').filter(d => d.sourceId === 'rune').length, 0, 'spent by the first hit');
  });
});

describe('0.8.365 R2 — the next attack against the target gains a bonus to the attack roll', () => {
  it('your next attack: a one-use attack bonus on the user, against that target only', () => {
    const r = parseEffectText('Your next attack against the target before the end of your next turn gains a +2 bonus to the attack roll.', { who: 'hit', sourceLabel: 'P' });
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{ kind: 'modifier', modifier: { source: 'P', applies: 'attack', type: 'untyped', value: 2, against: { vsCreature: 'target' } }, duration: 'eont', who: 'self', oneUse: true }]);
  });
  it('the next attack (anyone\'s): a one-use -2 to the target\'s defenses, spent by the next attack against it — never the target\'s own bonus', () => {
    const r = parseEffectText('The next attack against the target before the end of your next turn gains a +2 bonus to the attack roll.', { who: 'hit', sourceLabel: 'P' });
    assert.deepEqual(r.effects, [{ kind: 'defenseBonus', value: -2, which: 'all', duration: 'eont', who: 'target', oneUse: true, bonusType: 'untyped' }]);
  });
});

describe('0.8.365 R2 — a bonus equal to an ability modifier', () => {
  it('"a power bonus to AC equal to your Wisdom modifier" is read with the owner\'s scores', () => {
    const r = parseEffectText('Until the end of your next turn, you gain a power bonus to AC equal to your Wisdom modifier.', { who: 'hit', abilities: AB });
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{ kind: 'defenseBonus', value: 4, which: ['ac'], duration: 'eont', who: 'self' }]);
  });
  it('without the scores it is still reported, not guessed', () => {
    const r = parseEffectText('Until the end of your next turn, you gain a power bonus to AC equal to your Wisdom modifier.', { who: 'hit' });
    assert.equal(r.effects.length, 0);
    assert.equal(r.notAutomated.length, 1);
  });
});

describe('0.8.365 R2 — the disagreements the scoreboard\'s engine column found', () => {
  it('a Miss line\'s "Half damage, and … (save ends both)": the group is read (Bitter-Frost Bolt)', () => {
    const r = parseEffectText('Half damage, and the target is slowed and gains vulnerable 5 to all damage (save ends both).', { who: 'miss' });
    assert.deepEqual(r.notAutomated, []);
    assert.equal(r.effects[0].kind, 'saveGroup');
  });
  it('"a -2 penalty to attack rolls, all defenses, and saving throws (save ends)": every object of the list (For Cormyr!)', () => {
    const r = parseEffectText('The target takes a -2 penalty to attack rolls, all defenses, and saving throws (save ends).', { who: 'hit', sourceLabel: 'P' });
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects.map(e => e.kind), ['attackPenalty', 'defenseBonus', 'modifier']);
  });
  it('enemies after a leading "In addition," never put their penalty on the user; "the enemy you hit" is the target', () => {
    const a = parseEffectText('In addition, enemies that have line of sight to you grant combat advantage to you and take a -2 penalty to attack rolls until the end of your next turn.', { who: 'effect' });
    assert.ok(!a.effects.some(e => (e as { who?: string }).who === 'self'), JSON.stringify(a.effects));
    const b = parseEffectText('The enemy you hit is dazed and takes a -2 penalty to attack rolls until the end of your next turn.', { who: 'effect' });
    assert.ok(b.effects.some(e => e.kind === 'attackPenalty' && e.who === 'target'), JSON.stringify(b.effects));
  });
});

describe('0.8.365 R2 — "you and your allies" names both', () => {
  it('you and your allies: the user and every ally', () => {
    const r = parseEffectText('You and your allies gain resist 5 to all damage until the end of your next turn.', { who: 'effect' });
    assert.deepEqual(r.effects.map(e => (e as { who?: string }).who).sort(), ['eachAlly', 'self']);
  });
  it('you and each ally in the blast: the blast\'s allies and the user (a blast never holds its user)', () => {
    const r = parseEffectText('You and each ally in the blast gain resist 5 to all damage until the end of your next turn.', { who: 'effect' });
    assert.deepEqual(r.effects.map(e => (e as { who?: string }).who).sort(), ['eachAllyInArea', 'self']);
  });
});
