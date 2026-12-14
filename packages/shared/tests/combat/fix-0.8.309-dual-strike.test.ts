/**
 * 0.8.309 — Dual Strike (Fighter At-Will 1, ID_FMP_POWER_2104): the delve refused two targets and the off-hand
 * never swung.
 *
 * Two faults, neither of them the secondary STAGE, which compiled correctly all along:
 *
 *   · The hand mark on a stage's ATTACK line was not read. 0.8.308/0.8.309 read "(off-hand weapon)" after a
 *     weapon TERM on a Hit line (25 cards); Dual Strike prints it after the defense instead — "Strength vs. AC
 *     (off-hand weapon)" — which 13 secondary stages and 11 primaries do. The stage therefore rolled the MAIN
 *     weapon's die, proficiency and enhancement for a swing the card says is the off hand's. `weaponFor`'s
 *     alternating-hands rule (which names Dual Strike in its own comment) counts the swings of ONE use, and a
 *     secondary stage is its own use, so it never reached it.
 *   · A seat naming BOTH creatures was refused, because the printed count is the PRIMARY's. The card really does
 *     hit two, and the surplus is the secondary's target.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.309-dual-strike.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { parseAttackLine } from '../../src/powerMath.js';
import { arena, dagger, longsword, monster, pc, runner } from './harness.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 };

/** The prod card, exactly as the compendium prints it (uuid f2336866-03a3-4038-bd25-52b21208711c). */
const DUAL_STRIKE: Record<string, string> = {
  'Hit': '1[W] damage.',
  ' Hit': '1[W] damage.',
  'Effect': 'Make a secondary attack.',
  'Keywords': 'Martial, Weapon',
  'Power Type': 'Attack',
  'Action Type': 'Standard action',
  'Attack Type': 'Melee weapon',
  'Power Usage': 'At-Will',
  'Requirement': 'You must be wielding two melee weapons.',
  'Primary Attack': 'Strength vs. AC (main weapon)',
  'Primary Target': 'One creature',
  ' Secondary Attack': 'Strength vs. AC (off-hand weapon)',
  ' Secondary Target': 'One creature other than the primary target',
};

function compile(fields: Record<string, string>, over: Partial<PcPowerInput> = {}): PowerDef & { notAutomated?: string[] } {
  const attackLine = fields['Attack'] ?? fields['Primary Attack'] ?? null;
  const input: PcPowerInput = {
    id: 'ds', name: 'Dual Strike', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Fighter', level: 1,
    target: fields['Target'] ?? fields['Primary Target'] ?? null, attackLine,
    hitLine: fields['Hit'] ?? null, missLine: fields['Miss'] ?? null, effectLine: fields['Effect'] ?? null,
    requirementLine: fields['Requirement'] ?? null,
    ...stageLinesFrom(fields),
    computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
    ...over,
  } as PcPowerInput;
  return compilePcPower(input, { level: 1, abilities: AB, weaponDieExpr: '1d8', className: 'fighter' } as never).def;
}

// ── the compiler ──────────────────────────────────────────────────────────

describe('0.8.309 — Dual Strike compiles a secondary that swings the OFF HAND', () => {
  it('the secondary stage excludes the primary target and is bound to the off hand', () => {
    const def = compile(DUAL_STRIKE);
    assert.deepEqual(def.notAutomated ?? [], [], 'the whole card reads');

    // The stage itself was never the problem — it compiled before this fix too.
    const sec = def.secondary;
    assert.ok(sec, 'the card has a secondary stage');
    assert.equal(sec.targets.exclude, 'primaryTarget', '"One creature other than the primary target"');
    assert.equal(sec.targets.count, 'one');
    assert.equal(def.secondaryAlways, true, '"Make a secondary attack." — it happens on a miss too');

    // What WAS missing: the hand.
    assert.equal(sec.attack?.hand, 'offHand', 'the secondary swings the off-hand weapon');
    assert.equal(def.attack?.hand, 'main', 'and the primary swings the main weapon');

    // The stage's damage follows its attack's hand, so the die comes from the same weapon as the roll.
    const dmg = sec.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage');
    assert.equal(dmg.damage.hand, 'offHand');
    assert.equal(dmg.damage.weaponDice, 1);
  });

  it('a card that marks no hand is unchanged — one weapon, nothing to choose', () => {
    const plain = { ...DUAL_STRIKE, 'Primary Attack': 'Strength vs. AC', ' Secondary Attack': 'Strength vs. AC' };
    const def = compile(plain);
    assert.equal(def.attack?.hand, undefined);
    assert.equal(def.secondary?.attack?.hand, undefined);
    const dmg = def.secondary?.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage' && dmg.damage.hand === undefined, 'the main weapon, as always');
  });

  it('a hand the HIT line marked for a term wins — the card said which hand that one is', () => {
    // 0.8.308's per-term reading is finer than anything the attack line can say, so it is never overwritten.
    const def = compile({ ...DUAL_STRIKE, ' Hit': '1[W] damage (main weapon).' });
    const dmg = def.secondary?.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage');
    assert.equal(def.secondary?.attack?.hand, 'offHand', 'the attack roll is still the off hand\'s');
    assert.notEqual(dmg.damage.hand, 'offHand', 'but the term the Hit line marked keeps its own hand');
  });

  it('the mark is read by one shared reader, on the attack line as on a damage term', () => {
    assert.equal(parseAttackLine('Strength vs. AC (off-hand weapon)')?.hand, 'offHand');
    assert.equal(parseAttackLine('Strength vs. AC (main weapon)')?.hand, 'main');
    assert.equal(parseAttackLine('Strength vs. AC')?.hand, undefined);
    // The defense and the bonus are untouched by the qualifier.
    const p = parseAttackLine('Strength + 2 vs. Reflex (off-hand weapon)');
    assert.equal(p?.defense, 'Reflex');
    assert.equal(p?.inlineBonus, 2);
  });

  // The sibling: a secondary stage that marks the off hand on a card that also prints a Miss line.
  it('Sweeping Slash (a sibling that marks the off hand on its secondary) binds the same way', () => {
    const def = compile({
      'Primary Attack': 'Strength vs. AC (main weapon)',
      'Primary Target': 'One creature',
      'Hit': '1[W] + Strength modifier damage.',
      'Effect': 'Make a secondary attack.',
      ' Secondary Attack': 'Strength vs. AC (off-hand weapon)',
      ' Secondary Target': 'One creature other than the primary target',
      ' Hit': '1[W] + Strength modifier damage.',
      ' Miss': 'Half damage.',
    });
    assert.equal(def.secondary?.attack?.hand, 'offHand');
    const dmg = def.secondary?.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage' && dmg.damage.hand === 'offHand');
  });
});

// ── the engine ────────────────────────────────────────────────────────────

describe('0.8.309 — both swings land, each with its own weapon', () => {
  const scene = (): ReturnType<typeof runner> => {
    const def = compile(DUAL_STRIKE);
    return runner(createEncounter({
      seed: 9, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
      combatants: [
        pc('hero', { initiativeBonus: 30, powers: [def], weapon: longsword, offHand: dagger, abilities: AB }),
        monster('a', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, maxHp: 80 }),
        monster('b', { initiativeBonus: -1, pos: { x: 2, y: 3, elev: 0 }, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, maxHp: 80 }),
        monster('c', { initiativeBonus: -2, pos: { x: 1, y: 2, elev: 0 }, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, maxHp: 80 }),
      ],
    } as never));
  };

  const dice = (g: ReturnType<typeof runner>): string[] => g.log.map(e => e.body)
    .filter((e): e is Extract<typeof e, { type: 'RollMade' }> => e.type === 'RollMade' && e.kind === 'damage')
    .map(e => e.expr ?? '');

  it('the seat may name BOTH creatures: the first is the primary\'s, the second the secondary\'s', () => {
    const g = scene();
    g.start();
    assert.deepEqual(g.check({ type: 'Attack', actorId: 'hero', powerId: 'ds', targetIds: ['a', 'b'] }).reasons, [],
      'two targets are legal — the card hits two creatures');
    g.d20(15, 15).die(8, 5, 5).die(4, 3, 3);
    g.do({ type: 'Attack', actorId: 'hero', powerId: 'ds', targetIds: ['a', 'b'] });
    // Both were hit, and the SECOND named creature is the one the off-hand swung at.
    assert.ok(g.at('a').hp < 80, 'the primary target took the main weapon\'s swing');
    assert.ok(g.at('b').hp < 80, 'the creature the seat named second took the off-hand swing');
    assert.equal(g.at('c').hp, 80, 'nobody else was touched');
    assert.deepEqual(dice(g), ['1d8', '1d4'], 'longsword then dagger');
  });

  it('naming ONE creature still lets the stage pick its own, and still swings the off hand', () => {
    const g = scene();
    g.start();
    g.d20(15, 15).die(8, 5, 5).die(4, 3, 3);
    g.do({ type: 'Attack', actorId: 'hero', powerId: 'ds', targetIds: ['a'] });
    assert.ok(g.at('a').hp < 80);
    assert.deepEqual(dice(g), ['1d8', '1d4'], 'the off-hand die even when the engine chose the second creature');
  });

  it('a THIRD creature is still the error it always was', () => {
    const g = scene();
    g.start();
    assert.deepEqual(g.check({ type: 'Attack', actorId: 'hero', powerId: 'ds', targetIds: ['a', 'b', 'c'] }).reasons,
      ['Dual Strike targets one creature, not 3']);
  });

  it('with nothing in the off hand the stage still swings, with the weapon that is held', () => {
    // Dual Strike's own Requirement refuses a one-weapon fighter before this can be reached, correctly. The
    // fallback is about a card that marks a hand WITHOUT demanding two weapons — a shield in the off hand, a
    // weapon dropped mid-encounter — where the swing must still happen rather than vanish.
    const { Requirement: _r, ...noRequirement } = DUAL_STRIKE;
    void _r;
    const def = compile(noRequirement);
    const g = runner(createEncounter({
      seed: 9, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
      combatants: [
        pc('hero', { initiativeBonus: 30, powers: [def], weapon: longsword, abilities: AB }),
        monster('a', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, maxHp: 80 }),
        monster('b', { initiativeBonus: -1, pos: { x: 2, y: 3, elev: 0 }, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, maxHp: 80 }),
      ],
    } as never));
    g.start();
    g.d20(15, 15).die(8, 5, 5);
    g.do({ type: 'Attack', actorId: 'hero', powerId: 'ds', targetIds: ['a'] });
    assert.deepEqual(dice(g), ['1d8', '1d8'], 'the main weapon answers rather than the swing vanishing');
  });
});
