/**
 * 0.8.301 (schema 68) — Flurry of Blows, the whole card (a user's sixth pass, after the 0.8.300 room fix):
 *   1. "during your turn" is a real filter now — an opportunity attack on an enemy's turn does not flurry;
 *      the grammar folds the phrase into every trigger that prints it (24 cards).
 *   2. "One creature" at Melee 1 is any adjacent enemy: the attack's own target leads, and a target the attack
 *      killed drops out so the flurry finishes the neighbour.
 *   3. The card a delve seat plays — compiled from the printed text — carries the Target-line scaling and the
 *      not-targeted bonus (0.8.297 had put them on the override only, which an owned card never uses).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.301-flurry-own-turn.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compilePcPower, keyAbilitiesOf, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Effect, PowerDef } from '../../src/combat/types.js';
import { cell, encounter, evs, mba, monster, pathTo, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 22, int: 10, wis: 18, cha: 10 };

function flurryPower(level: number): PowerDef {
  const data = classFeaturesFor('monk', level, ['Stone Fist Flurry of Blows'], { abilities: AB });
  const trigger = (data.triggers ?? []).find(x => x.feature === 'flurry');
  assert.ok(trigger, 'the flurry trigger compiles');
  return power({
    id: 'pw-flurry', name: 'Stone Fist Flurry of Blows', kind: 'feature', action: 'none', usage: { kind: 'atWill' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, trigger: trigger!,
  });
}
const flurryFired = (events: ReturnType<typeof runner>['log']) => evs(events, 'TriggerFired').filter(e => /Flurry/.test(e.label ?? '')).length;
const flurryDamage = (events: ReturnType<typeof runner>['log']) => evs(events, 'DamageApplied').filter(e => /Flurry/.test(e.label ?? '')).map(e => [e.targetId, e.amount] as const);

describe('0.8.301 — "during your turn" is a filter the grammar keeps', () => {
  it('the five flurry cards, Dual Weapon Attack, Spiral Dance Assault: ownTurn rides the filter and the phrase is gone from the event', () => {
    for (const [line, when] of [
      ['You hit with an attack during your turn', 'hit'],
      ['You hit with an attack during your turn.', 'hit'],
      ['You hit with a melee basic attack on your turn', 'hit'],
      ['You hit an enemy with a melee attack on your turn.', 'hit'],
      ['During your turn, you hit an enemy with a melee basic attack using a one-handed weapon while your other hand holds no weapon or shield.', 'hit'],
    ] as const) {
      const t = parseTriggerText(line, 'you');
      assert.ok(t, line);
      assert.equal(t!.when, when, line);
      assert.equal(t!.filter?.ownTurn, true, line);
    }
    // The override sets it too, and a line without the phrase does not carry it.
    assert.equal(flurryPower(5).trigger?.filter?.ownTurn, true);
    assert.equal(parseTriggerText('You hit with an attack.', 'you')?.filter?.ownTurn, undefined);
  });
});

describe('0.8.301 — the flurry fires on the monk\'s turn only', () => {
  // Monk at (4,4) with the orc adjacent at (5,4); the orc has the initiative and walks away, provoking.
  const board = () => {
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, level: 5, abilities: AB, powers: [mba(12, '1d8+6', { id: 'pw-mba' }), flurryPower(5)] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, speed: 6 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'orc');
    return r;
  };
  it('an opportunity attack that hits on the enemy\'s turn does not flurry; the monk\'s own hit next turn does', () => {
    const r = board();
    r.d20(19);
    const walk = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(5, 4), cell(8, 4)), mode: 'walk' });
    assert.equal(evs(walk, 'OATaken').length, 1, 'the monk took the opportunity attack');
    assert.equal(evs(walk, 'AttackResolved').filter(e => e.attackerId === 'monk' && e.outcome !== 'miss').length, 1, 'and hit');
    assert.equal(flurryFired(walk), 0, 'no flurry off an opportunity attack: it is the orc\'s turn');
    r.do({ type: 'EndTurn', actorId: 'orc' });
    assert.equal(r.turn(), 'monk');
    r.do({ type: 'Move', actorId: 'monk', path: pathTo(cell(4, 4), cell(7, 4)), mode: 'walk' });
    r.d20(19);
    const own = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(flurryFired(own), 1, 'the monk\'s own hit flurries');
  });
});

describe('0.8.301 — "One creature" at Melee 1 is any adjacent enemy', () => {
  const slay = power({
    id: 'pw-slay', name: 'Slay', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 40, type: [] } }],
  });
  const board = (auto: boolean, targetHp: number) => {
    const r = runner(encounter({ options: { autoPlayerReactions: auto }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB, powers: [slay, flurryPower(5)] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: targetHp }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(15);
    return { r, events: r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-slay', targetIds: ['a'] }) };
  };
  it('the engine flurries the creature the attack hit while it stands (no bonus: it was the target)', () => {
    const { events } = board(true, 80);
    assert.deepEqual(flurryDamage(events), [['a', 6]]);
  });
  it('a target the attack killed drops out: the flurry finishes the neighbour, with the not-targeted +2', () => {
    const { events } = board(true, 30);
    assert.equal(evs(events, 'Died').length, 1);
    assert.deepEqual(flurryDamage(events), [['b', 8]]);
  });
  it('a seat is asked when two neighbours qualify, the target first; alone with the neighbour it is not asked', () => {
    const asked = board(false, 80);
    const w = evs(asked.events, 'DecisionOpened').map(e => e.decision).filter(x => x.kind === 'chooseTarget');
    assert.equal(w.length, 1);
    assert.deepEqual((w[0] as { candidates: string[] }).candidates, ['a', 'b'], 'the attack\'s own target leads');
    const after = asked.r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: w[0].id, targetId: 'b' });
    assert.deepEqual(flurryDamage(after), [['b', 8]]);
    const alone = board(false, 30);
    assert.equal(evs(alone.events, 'DecisionOpened').filter(e => e.decision.kind === 'chooseTarget').length, 0, 'one candidate: no window');
    assert.deepEqual(flurryDamage(alone.events), [['b', 8]]);
  });
});

describe('0.8.301 — the card a delve seat plays carries the scaling and the bonus', () => {
  // The printed row, verbatim from the compendium (ID_FMP_POWER_11207 / ID_FMP_POWER_16131).
  const STONE_FIST = { Class: 'ID_FMP_CLASS_362', Effect: "The target takes damage equal to 3 + your Strength modifier. If the target wasn't targeted by the triggering attack, the damage increases by 2 (4 at 11th level and 6 at 21st level).", Target: 'One creature\rLevel 11: One or two creatures\rLevel 21: Each enemy adjacent to you', Display: 'Monk Feature', Special: 'You can use this power only once per round.', Trigger: 'You hit with an attack during your turn', Keywords: 'Psionic', 'Power Type': 'Feature', 'Action Type': 'No Action', 'Attack Type': 'Melee 1', 'Power Usage': 'At-Will' };
  const DESERT_WIND = { Class: 'ID_FMP_CLASS_362', Effect: "The target takes 2 + your Charisma modifier fire damage. If the target wasn't targeted by the triggering attack, it also takes a -2 penalty to attack rolls for any attack that includes you as a target until the end of your next turn. You can then shift 1 square.", Target: 'One creature\r\tLevel 11: One or two creatures\r\tLevel 21: Each enemy adjacent to you', Display: 'Monk Feature', Special: 'You can use this power only once per round.', Trigger: 'You hit with an attack during your turn.', Keywords: 'Psionic', 'Power Type': 'Feature', 'Action Type': 'No Action', 'Attack Type': 'Melee 1', 'Power Usage': 'At-Will' };
  function compile(name: string, f: Record<string, string>, level: number) {
    const pick = (...keys: string[]): string | null => { for (const k of keys) { const v = f[k]; if (v != null && String(v).trim()) return String(v); } return null; };
    const input: PcPowerInput = {
      id: `test-${name}`, name, usage: f['Power Usage'] ?? null, usageRaw: f['Power Usage'] ?? null,
      actionType: f['Action Type'] ?? null, attackType: f['Attack Type'] ?? null, rangeLine: f['Attack Type'] ?? null,
      keywords: (f['Keywords'] ?? '').split(',').map(k => k.trim()).filter(Boolean), className: 'monk', level: null,
      target: pick('Targets', 'Target'), attackLine: pick('Attack'), hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'),
      triggerLine: pick('Trigger'), specialLine: pick('Special'), requirementLine: null, sustainLine: null, ...stageLinesFrom(f),
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Feature',
    } as PcPowerInput;
    const keys = keyAbilitiesOf('monk');
    return compilePcPower(input, { level, abilities: AB, weaponDieExpr: '1d8', ...(keys ? { primaryAbility: keys[0] ?? null, secondaryAbility: keys[1] ?? null, tertiaryAbility: keys[2] ?? null } : {}) });
  }
  type Pick = Extract<Effect, { kind: 'choose' }>;
  type Dmg = Extract<Effect, { kind: 'damage' }>;
  it('Stone Fist at 5 / 15 / 25: one pick, two nested picks, each adjacent enemy — with +2 / +4 / +6 on the packet', () => {
    const at5 = compile('Stone Fist Flurry of Blows', STONE_FIST, 5).def.trigger!;
    assert.equal(at5.when, 'afterAttack');
    assert.deepEqual(at5.filter, { ownTurn: true, onlyOnHit: true, oncePerRound: true });
    const p5 = at5.then.effects![0] as Pick;
    assert.equal(p5.kind, 'choose'); assert.equal(p5.prefer, 'target');
    assert.deepEqual(p5.then.map(e => e.kind), ['damage']);
    assert.equal((p5.then[0] as Dmg).damage.dice, '6');
    assert.equal((p5.then[0] as Dmg).damage.notAttackTargetBonus, 2);
    const at15 = compile('Stone Fist Flurry of Blows', STONE_FIST, 15);
    const p15 = at15.def.trigger!.then.effects![0] as Pick;
    assert.deepEqual(p15.then.map(e => e.kind), ['damage', 'choose']);
    assert.equal((p15.then[0] as Dmg).damage.notAttackTargetBonus, 4);
    assert.equal((p15.then[1] as Pick).except, 'hitThisList');
    assert.ok(!at15.notAutomated.some(n => /damage increases by/.test(n)), `the increase is automated now: ${JSON.stringify(at15.notAutomated)}`);
    const at25 = compile('Stone Fist Flurry of Blows', STONE_FIST, 25).def.trigger!.then.effects!;
    assert.deepEqual(at25.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'eachAdjacentEnemy']]);
    assert.equal((at25[0] as Dmg).damage.notAttackTargetBonus, 6);
  });
  it('Desert Wind is a flurry too: once per round, own turn, fire damage per creature, the monk\'s shift once after the picks', () => {
    const t = compile('Desert Wind Flurry of Blows', DESERT_WIND, 15).def.trigger!;
    assert.equal(t.when, 'afterAttack');
    assert.deepEqual(t.filter, { ownTurn: true, onlyOnHit: true, oncePerRound: true });
    const fx = t.then.effects!;
    assert.equal(fx[0].kind, 'choose');
    const d = (fx[0] as Pick).then[0] as Dmg;
    assert.deepEqual(d.damage.type, ['fire']);
    assert.ok(fx.slice(1).some(e => e.kind === 'shift'), `the shift is the monk's, outside the picks: ${JSON.stringify(fx.map(e => e.kind))}`);
  });
});
