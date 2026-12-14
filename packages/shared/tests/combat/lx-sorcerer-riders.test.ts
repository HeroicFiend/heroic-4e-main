/**
 * 0.8.290 — a user's sorcerer delve (tracker NNIxfsJAhYQLJFu0l0bo).
 *
 *  - Chaos Bolt: the Wild Magic line ("If you rolled an even number for the primary attack roll, make a secondary
 *    attack") reaches the compiler as Effect text when the sorcerer has that Spell Source; the secondary is gated
 *    on the primary's natural roll being even, aims at a creature OTHER than the one just hit ("You can attack a
 *    creature only once with a single use of this power"), and that sentence is the rule, not a note.
 *  - Lightning Strike: "An enemy of your choice other than the target and within 10 squares of the target takes
 *    lightning damage equal to your Dexterity modifier" is a rider on ANOTHER enemy near the target — it had been
 *    aimed at the target itself.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/lx-sorcerer-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { predicateFrom } from '../../src/combat/effectText.js';
import { encounter, evs, monster, pc, runner } from './harness.js';

const CTX = { level: 10, abilities: { str: 10, con: 14, dex: 14, int: 11, wis: 10, cha: 20 } } as any;

function chaosBolt() {
  return compilePcPower({
    id: 'pw-chaos-bolt', name: 'Chaos Bolt', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10',
    keywords: ['Arcane', 'Implement', 'Psychic'], className: 'Sorcerer', level: 1,
    target: 'One creature', attackLine: 'Charisma vs. Will', hitLine: '1d10 + Charisma modifier psychic damage.', missLine: null,
    // The seat folded the " Wild Magic" field into the Effect text for a Wild Magic sorcerer (heroSetup withFeatureRiderLines).
    // 0.8.330 (lane pn-wrong-auto-3): it places it under the Hit now, where the book prints it — the compiler reads the
    // gate there too (fix-0.8.330-wrong-auto-3.test.ts); this Effect-line reading still holds for a card that prints it so.
    effectLine: 'If you rolled an even number for the primary attack roll, make a secondary attack.',
    secondaryAttackLine: 'Charisma vs. Will', secondaryTargetLine: 'One creature within 5 squares of the target last hit by this power',
    secondaryHitLine: '1d6 psychic damage. If you rolled an even number for the secondary attack roll, repeat the secondary attack. You can attack a creature only once with a single use of this power.',
  } as any, CTX);
}

describe('0.8.290 — Chaos Bolt (Wild Magic)', () => {
  it('the parity clause is a predicate', () => {
    assert.deepEqual(predicateFrom('you rolled an even number for the primary attack roll'), { kind: 'rollParity', parity: 'even' });
    assert.deepEqual(predicateFrom('if you rolled an odd number on the attack roll'), { kind: 'rollParity', parity: 'odd' });
  });

  it('compiles: the secondary is gated on an even primary roll and aims elsewhere', () => {
    const { def, notAutomated } = chaosBolt();
    assert.ok(def.secondary, 'a secondary stage');
    assert.equal(def.secondaryAlways, true, 'the Effect line announces the stage');
    assert.deepEqual(def.secondaryRequires, { kind: 'rollParity', parity: 'even' });
    assert.equal(def.secondary!.targets.exclude, 'primaryTarget', 'once per creature: not the one just hit');
    assert.ok(!notAutomated.some(n => /only once/i.test(n)), `the once-per-creature sentence is the rule, not a note: ${notAutomated.join(' | ')}`);
    assert.ok(!notAutomated.some(n => /even number for the primary/i.test(n)), `the gate is not a note: ${notAutomated.join(' | ')}`);
    // The repeat-while-even loop is still honestly noted.
    assert.ok(notAutomated.some(n => /repeat the secondary attack/i.test(n)), 'the repeat is noted');
  });

  it('at the table: an even primary roll makes the secondary against the OTHER enemy; an odd one does not', () => {
    const { def } = chaosBolt();
    const table = (natural: number) => {
      const r = runner(encounter({ combatants: [
        pc('sorc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
        monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('ogre', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] }));
      r.start();
      r.d20(natural, 15);
      return evs(r.do({ type: 'Attack', actorId: 'sorc', powerId: 'pw-chaos-bolt', targetIds: ['orc'] }), 'AttackDeclared');
    };
    const even = table(18);
    assert.equal(even.length, 2, `even: primary then secondary: ${JSON.stringify(even.map(e => [e.powerId, e.targetIds]))}`);
    assert.equal(even[1].powerId, 'pw-chaos-bolt-secondary');
    assert.deepEqual(even[1].targetIds, ['ogre'], 'the secondary goes to the enemy not yet attacked');
    const odd = table(17);
    assert.equal(odd.length, 1, `odd: no secondary: ${JSON.stringify(odd.map(e => e.powerId))}`);
  });
});

describe('0.8.290 — Lightning Strike', () => {
  it('the Dexterity-modifier damage lands on an enemy of your choice near the target, not on the target', () => {
    const { def } = compilePcPower({
      id: 'pw-ls', name: 'Lightning Strike', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10',
      keywords: ['Arcane', 'Implement', 'Lightning'], className: 'Sorcerer', level: 1, target: 'One creature', attackLine: 'Charisma vs. Reflex',
      hitLine: '1d8 + Charisma modifier lightning damage. An enemy of your choice other than the target and within 10 squares of the target takes lightning damage equal to your Dexterity modifier.',
      missLine: null, effectLine: null,
    } as any, CTX);
    const riders = (def.hit ?? []).filter(e => e.kind === 'damage') as Array<{ kind: 'damage'; who?: string; damage: { ability?: string } }>;
    assert.equal(riders.length, 2, JSON.stringify(def.hit));
    assert.equal(riders[1].damage.ability, 'dex');
    assert.equal(riders[1].who, 'oneEnemyWithin10OfTarget');
  });
});
