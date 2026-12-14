/**
 * Coverage batch 4 (`modifier.timedMissed` + `attack.rollBonusOnThis`) — timed bonuses and penalties whose OBJECT the
 * modifier grammar had missed or read past. Sub-step 1: "against <a creature>" after an attack, damage or defense
 * object — a kind of creature ("against Large or larger creatures", "against enemies marked by you"), "you" (the creature
 * that applied the effect: "the target takes a -2 penalty to attack rolls against you"), and, in the body of a trigger,
 * the creature whose event it answers ("… you gain a +2 bonus to attack rolls against THAT ENEMY"). Before, the first and
 * the last were reported whole, and "against you" was read past on a penalty (it counted against everyone).
 * Card text: the production API, 2026-09-24.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/cov-b4-modifiers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { Command, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

interface Card { name: string; level: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; trigger?: string; keywords?: string[] }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Encounter', usageRaw: c.usage ?? 'Encounter',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Melee weapon', rangeLine: c.range ?? 'Melee weapon', keywords: c.keywords ?? ['Martial', 'Weapon'],
    className: null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Strength vs. AC' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: c.trigger ?? null, computedAttackBonus: c.attack === null ? null : 8, computedDamageExpression: null, targetDefense: c.attack === null ? null : 'AC',
  } as never, { level: c.level, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
function feat(name: string, text: string): { triggers: TriggerDef[]; notes: string[] } {
  const r = compileFeature({ id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, kind: 'feat', text } as never, { level: 11, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 } } as never);
  return { triggers: r.triggers, notes: r.notAutomated };
}

const MORADIN: Card = { name: 'Moradin\'s Resolve', level: 1, action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Divine'],
  effect: 'Until the end of your next turn, you gain a +2 bonus to attack rolls against Large or larger creatures.' };
const ABASHING: Card = { name: 'Abashing Stab', level: 11,
  hit: '3[W] + Strength modifier damage, and the target is marked until the start of your next turn. Until the start of your next turn, the target takes a –2 penalty to attack rolls against you but gains a +5 bonus to damage rolls against you.' };
const DISRUPTIVE: Card = { name: 'Disruptive Premonition', level: 12, action: 'Immediate Interrupt', attack: 'Charisma vs. Will', range: 'Ranged 10', target: 'The triggering enemy', keywords: ['Divine', 'Implement'],
  trigger: 'An enemy within 10 squares of you hits or misses you or an ally', hit: '3d10 + Charisma or Wisdom modifier damage, and the target takes a -4 penalty to attack rolls against you (save ends).' };
const WHITE_LOTUS = 'When you hit an enemy with an arcane at-will attack power, you gain a +1 bonus to your defenses against that enemy until the start of your next turn.';
const COMBAT_INTUITION = 'Whenever you miss an enemy with a melee attack, you gain a +2 bonus to opportunity attack rolls against that enemy until the start of your next turn.';
const DEATH_REPRISAL = 'When an enemy\'s attack reduces you to 0 or fewer hit points, you gain a +2 bonus to attack rolls against that enemy until the end of your next turn.';

describe('coverage batch 4 — "against <a creature>" on a timed modifier (the grammar)', () => {
  it('a kind of creature is a predicate on the creature attacked (Moradin\'s Resolve)', () => {
    const { def, notes } = compile(MORADIN);
    assert.deepEqual(notes, []);
    assert.deepEqual(def.effect, [{ kind: 'modifier', who: 'self', duration: 'eont',
      modifier: { source: 'Moradin\'s Resolve', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'target.size', any: ['large', 'huge', 'gargantuan'] } } }]);
  });

  it('"against you" scopes the target\'s penalty (and its bonus) to the user — Abashing Stab, Disruptive Premonition (save ends)', () => {
    const ab = compile(ABASHING);
    assert.deepEqual(ab.notes, []);
    const mods = ab.def.hit.filter(e => e.kind === 'modifier');
    assert.deepEqual(mods.map(e => e.kind === 'modifier' && { who: e.who, duration: e.duration, applies: e.modifier.applies, value: e.modifier.value, against: e.modifier.against }), [
      { who: 'target', duration: 'sont', applies: 'attack', value: -2, against: { vsCreature: 'source' } },
      { who: 'target', duration: 'sont', applies: 'damage', value: 5, against: { vsCreature: 'source' } },
    ]);
    assert.ok(!ab.def.hit.some(e => e.kind === 'attackPenalty'), 'no unscoped penalty');
    const dp = compile(DISRUPTIVE);
    const pen = dp.def.hit.find(e => e.kind === 'modifier');
    assert.ok(pen && pen.kind === 'modifier', JSON.stringify(dp.notes));
    assert.deepEqual({ who: pen.who, duration: pen.duration, value: pen.modifier.value, against: pen.modifier.against }, { who: 'target', duration: 'saveEnds', value: -4, against: { vsCreature: 'source' } });
  });

  it('in a trigger\'s body, "that enemy" is the creature whose event it answers (White Lotus Defense, Combat Intuition)', () => {
    const wl = feat('White Lotus Defense', WHITE_LOTUS);
    assert.deepEqual(wl.notes, []);
    assert.deepEqual(wl.triggers[0].then.effects, [{ kind: 'defenseBonus', value: 1, which: 'all', duration: 'sont', who: 'self', bonusType: 'untyped', against: { vsCreature: 'triggering' } }]);
    const ci = feat('Combat Intuition', COMBAT_INTUITION);
    assert.deepEqual(ci.notes, []);
    const [m] = ci.triggers[0].then.effects;
    assert.ok(m.kind === 'modifier');
    // "OPPORTUNITY attack rolls" had been read past: the +2 counted on every attack roll against that enemy.
    assert.deepEqual({ against: m.modifier.against, predicate: m.modifier.predicate }, { against: { vsCreature: 'triggering' }, predicate: { kind: 'opportunityAttack' } });
  });

  it('fail loud: a creature the grammar cannot name, "against you" on a group that names the user, a head that names the attack\'s outcome', () => {
    const read = (s: string) => parseEffectText(s, { who: 'hit', sourceLabel: 'Probe' });
    // Little Bait, Irregular Dispersal: "against your allies" — the unscoped penalty had landed.
    for (const s of ['the target takes a -5 penalty to attack rolls against your allies until the end of your next turn.',
      'You take a -4 penalty to attack rolls against your allies until the end of your next turn.',
      // Gruesome Kill: the subject reads as the user; the -2 had been handed to the user.
      'Each enemy that can see you takes a -2 penalty to attack rolls against you until the start of your next turn.']) {
      const r = read(s);
      assert.deepEqual(r.effects, [], s);
      assert.equal(r.notAutomated.length, 1, s);
    }
    // Death Reprisal: "an enemy's attack reduces you to 0 or fewer hit points" had read as any enemy attack on the user.
    const dr = feat('Death Reprisal', DEATH_REPRISAL);
    assert.deepEqual(dr.triggers, []);
    assert.ok(dr.notes.length > 0);
    // Not in a trigger's body: "that enemy" names nothing the grammar can bind.
    assert.equal(read('You gain a +2 bonus to attack rolls against that enemy until the end of your next turn.').effects.length, 0);
  });
});

// ── the engine ──────────────────────────────────────────────────────────────

const orcStats = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const termOf = (events: ReturnType<ReturnType<typeof runner>['do']>, label: RegExp): number[] =>
  evs(events, 'AttackResolved').flatMap(e => e.terms.filter(t => label.test(t.label)).map(t => t.value));

describe('coverage batch 4 — the engine', () => {
  it('Moradin\'s Resolve: +2 against the Large ogre, nothing against the Medium goblin', () => {
    const resolve = { ...compile(MORADIN).def, id: 'pw-resolve' };
    const r = runner(encounter({ combatants: [
      pc('dwf', { level: 5, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [resolve, mba(10, '1d4', { id: 'dwf-mba' })] }),
      monster('ogre', { size: 'large', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      monster('gob', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 1, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'dwf', powerId: 'pw-resolve' } as Command);
    r.d20(10);
    assert.deepEqual(termOf(r.do({ type: 'Attack', actorId: 'dwf', powerId: 'dwf-mba', targetIds: ['ogre'] } as Command), /Moradin/), [2]);
    r.at('dwf').actions.standard = 1;
    r.d20(10);
    assert.deepEqual(termOf(r.do({ type: 'Attack', actorId: 'dwf', powerId: 'dwf-mba', targetIds: ['gob'] } as Command), /Moradin/), []);
  });

  it('Abashing Stab: the orc takes -2 attacking the fighter, not attacking the ally', () => {
    const stab = { ...compile(ABASHING).def, id: 'pw-stab' };
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [stab] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...orcStats, powers: [mba(10, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 11, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-stab', targetIds: ['orc'] } as Command);
    r.untilTurn('orc');
    r.d20(10);
    assert.deepEqual(termOf(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ftr'] } as Command), /Abashing/), [-2]);
    r.at('orc').actions.standard = 1;
    r.d20(10);
    assert.deepEqual(termOf(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command), /Abashing/), [], 'the penalty is against the fighter alone');
  });

  it('White Lotus Defense: +1 to defenses against the enemy the arcane at-will hit, not against another', () => {
    const { triggers } = feat('White Lotus Defense', WHITE_LOTUS);
    const missile = power({ id: 'pw-missile', name: 'Magic Missile', keywords: ['arcane', 'implement', 'force'], usage: { kind: 'atWill' },
      area: { kind: 'ranged', range: 10 }, attack: { vs: 'ref', bonus: 40, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1', type: ['force'] } }] } as never);
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, defenses: { ac: 20, fort: 16, ref: 18, will: 16 }, powers: [missile], triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...orcStats, powers: [mba(10, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, ...orcStats, powers: [mba(10, '1d6', { id: 'gob-slam' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-missile', targetIds: ['orc'] } as Command);
    r.untilTurn('orc');
    r.d20(10);
    const byOrc = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['wiz'] } as Command), 'AttackResolved');
    assert.equal(byOrc[0].defenseValue, 21, 'AC 20 + 1 against the orc');
    r.untilTurn('gob');
    r.d20(10);
    const byGob = evs(r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-slam', targetIds: ['wiz'] } as Command), 'AttackResolved');
    assert.equal(byGob[0].defenseValue, 20, 'nothing against the goblin');
  });
});
