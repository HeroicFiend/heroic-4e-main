import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, Modifier } from '../../src/combat/types.js';
import { arena, longsword, monster, pc, runner } from './harness.js';

const ABILITIES = { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const PASSING_ATTACK_FIELDS = {
  Hit: '1[W] + Strength modifier damage, and you can shift 1 square. Make the secondary attack.',
  Keywords: 'Martial, Weapon',
  'Power Type': 'Attack',
  '     Attack': 'Strength + 2 vs. AC',
  'Action Type': 'Standard Action',
  'Attack Type': 'Melee weapon',
  'Power Usage': 'Encounter',
  'Primary Attack': 'Strength vs. AC',
  'Primary Target': 'One creature',
  '  Secondary Attack': '.',
  '     Secondary Target': 'One creature other than the primary target',
  '    Hit': '1[W] + Strength modifier damage.',
} as const;

function input(over: Partial<PcPowerInput> = {}): PcPowerInput {
  return {
    id: 'ID_FMP_POWER_1015', name: 'Passing Attack', usage: 'Encounter', actionType: 'Standard Action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'], className: 'Fighter',
    target: PASSING_ATTACK_FIELDS['Primary Target'], attackLine: PASSING_ATTACK_FIELDS['Primary Attack'],
    hitLine: PASSING_ATTACK_FIELDS.Hit, missLine: null, effectLine: null,
    computedAttackBonus: 8, computedDamageExpression: '1d8+4', targetDefense: 'AC',
    ...stageLinesFrom(PASSING_ATTACK_FIELDS),
    ...over,
  };
}

const ctx = (abilities = ABILITIES) => ({ level: 1, abilities, weaponDieExpr: '1d8' });

describe('pass65 — nested PC attack bonus deltas', () => {
  it('Passing Attack source adds its printed +2 and retains weapon delivery', () => {
    const { def, notAutomated } = compilePcPower(input(), ctx());
    assert.equal(def.attack?.bonus, 8);
    assert.equal(def.attack?.weapon, true);
    assert.equal(def.secondary?.attack?.bonus, 10);
    assert.equal(def.secondary?.attack?.weapon, true);
    assert.deepEqual(def.hit.find(effect => effect.kind === 'shift'),
      { kind: 'shift', squares: 1, who: 'self', optional: true });
    assert.deepEqual(notAutomated, []);
  });

  it('the PERMISSION word is what marks a shift optional, whoever the mover is', () => {
    // 0.8.309: the test is the printed word, not the mover. An IMPERATIVE shift stays mandatory — this row is
    // the proof that "you shift 1 square" did not move with the rest of the family.
    const mandatory = compilePcPower(input({
      hitLine: '1[W] + Strength modifier damage, and you shift 1 square. Make the secondary attack.',
    }), ctx()).def;
    assert.deepEqual(mandatory.hit.find(effect => effect.kind === 'shift'),
      { kind: 'shift', squares: 1, who: 'self' });

    // A permission the card hands to SOMEBODY ELSE is theirs to decline in exactly the same way; before
    // 0.8.309 only `move` read the word, so a granted "can shift" was walked for them.
    const otherCreature = compilePcPower(input({
      hitLine: '1[W] + Strength modifier damage, and the target can shift 1 square. Make the secondary attack.',
    }), ctx()).def;
    assert.equal((otherCreature.hit.find(effect => effect.kind === 'shift') as any)?.optional, true);

    // And the user's own permission, the shape this card actually prints.
    const own = compilePcPower(input(), ctx()).def;
    assert.equal((own.hit.find(effect => effect.kind === 'shift') as any)?.optional, true);
  });

  it('a different stage ability replaces only the primary ability contribution', () => {
    const { def, notAutomated } = compilePcPower(input({
      keywords: ['arcane', 'implement'],
      attackLine: 'Strength vs. Will',
      secondaryAttackLine: 'Dexterity + 2 vs. Will',
      secondaryHitLine: '1d6 + Dexterity modifier damage.',
      computedAttackBonus: 9,
      targetDefense: 'Will',
    }), ctx());
    assert.equal(def.attack?.bonus, 9);
    assert.equal(def.secondary?.attack?.bonus, 8, '9 - Strength 4 + Dexterity 1 + printed 2');
    assert.equal(def.secondary?.attack?.implement, true);
    assert.deepEqual(notAutomated, []);
  });

  it('primary inline bonuses are subtracted before secondary and tertiary flats are applied', () => {
    const { def, notAutomated } = compilePcPower(input({
      attackLine: 'Strength + 2 vs. AC',
      computedAttackBonus: 11,
      secondaryAttackLine: 'Strength vs. AC',
      tertiaryAttackLine: 'Dexterity + 1 vs. AC',
      tertiaryTargetLine: 'One creature',
      tertiaryHitLine: '1[W] + Dexterity modifier damage.',
    }), ctx());
    assert.equal(def.secondary?.attack?.bonus, 9, 'the primary +2 is not inherited by an unmodified stage');
    assert.equal(def.secondary?.secondary?.attack?.bonus, 7, '11 - Strength 4 - primary 2 + Dexterity 1 + tertiary 1');
    assert.equal(def.secondary?.secondary?.attack?.weapon, true);
    assert.deepEqual(notAutomated, []);
  });

  it('an unresolved primary ability keeps the supplied total and reports the fallback', () => {
    const { def, notAutomated } = compilePcPower(input({
      attackLine: null,
      computedAttackBonus: 9,
      secondaryAttackLine: 'Dexterity + 2 vs. AC',
    }), ctx());
    assert.equal(def.secondary?.attack?.bonus, 9);
    assert.ok(notAutomated.some(note => /secondary attack bonus kept the primary total.*primary attack line could not be resolved/i.test(note)),
      notAutomated.join(' | '));
  });

  it('runtime applies One-handed Weapon Talent exactly once to both Passing Attack stages', () => {
    const def = compilePcPower(input(), ctx()).def;
    const talent: Modifier = {
      id: 'pass65:one-handed-talent', source: 'One-handed Weapon Talent', applies: 'attack', type: 'untyped', value: 1,
      predicate: { kind: 'keyword', any: ['weapon'] },
    };
    for (const mode of ['table', 'delve'] as const) {
      const setup = {
        seed: 65,
        battlefield: arena(),
        options: { mode, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: mode === 'delve' },
        combatants: [
          pc('hero', { initiativeBonus: 30, powers: [def], weapon: longsword, modifiers: [talent] }),
          monster('primary', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
          monster('secondary', { initiativeBonus: -1, pos: { x: 2, y: 3, elev: 0 }, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
        ],
      };
      const game = runner(createEncounter(structuredClone(setup)));
      game.start();
      const preview = game.check({ type: 'Attack', actorId: 'hero', powerId: def.id, targetIds: ['primary'] });
      assert.equal(preview.preview?.perTarget?.[0]?.attackBonus, 9);
      assert.equal(preview.preview?.perTarget?.[0]?.terms.filter(term => term.label === talent.source).reduce((n, term) => n + term.value, 0), 1);
      game.d20(10, 10).die(8, 4, 4);
      game.do({ type: 'Attack', actorId: 'hero', powerId: def.id, targetIds: ['primary'] });
      for (let i = 0; i < 4 && game.state.pendingDecisions.length; i++) {
        const decision = game.state.pendingDecisions[0] as any;
        if (decision.kind === 'moveDestination') {
          const cell = decision.candidates.find((candidate: any) => candidate.x === 2 && candidate.y === 2);
          assert.ok(cell, `${mode}: optional Passing Attack shift must offer staying put`);
          game.do({ type: 'ChooseMoveDestination', actorId: decision.forId, decisionId: decision.id, cell });
        } else if (decision.kind === 'chooseTarget') {
          assert.ok(decision.candidates.includes('secondary'));
          game.do({ type: 'ChooseTarget', actorId: decision.forId, decisionId: decision.id, targetId: 'secondary' });
        } else {
          assert.fail(`unexpected Passing Attack decision: ${JSON.stringify(decision)}`);
        }
      }
      assert.equal(game.state.pendingDecisions.length, 0);
      const rolls = game.log.map(event => event.body).filter((event): event is Extract<typeof event, { type: 'RollMade' }> => event.type === 'RollMade' && event.kind === 'd20');
      assert.deepEqual(rolls.map(roll => [roll.label, roll.value]), [
        ['Passing Attack vs primary', 19],
        ['Passing Attack (secondary) vs secondary', 21],
      ]);
      for (const roll of rolls) {
        assert.equal(roll.breakdown.filter(term => term.label === talent.source).reduce((n, term) => n + term.value, 0), 1);
      }
    }
  });
});
