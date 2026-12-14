/**
 * 0.8.307 — "Not sure if there's any z-axis support, didn't see a way to specify the height I want to levitate
 * to (or determine the ceiling height)" (ticket ez8HonKTFrfN8cQyDrWi).
 *
 * The board is flat: `Position.elev` is the GROUND height of the square a creature stands on
 * (`battlefield.elevation`), not an altitude a creature can choose, and there is no ceiling in the model. That
 * stays true — but the grammar was reading a printed VERTICAL move as a horizontal one, which is worse than
 * not modelling it. Levitate (Wizard Daily 1, PHB p.160):
 *
 *   Effect: "You can move 4 squares vertically and remain there, hovering above the ground. …"
 *
 * compiled to `{kind:'move', squares:4, optional:true}` — four squares along the floor, free of charge, once a
 * day. It is reported now, with the rest of the card's aloft rules, so the player reads what the engine is not
 * doing instead of walking on it. 14 prod rows print "squares vertically" (Levitate, both Continuous
 * Levitations, Boots of Levitation).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.307-vertical-move.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey } from '../../src/combat/types.js';

const AB: Record<AbilityKey, number> = { str: 10, con: 12, dex: 14, int: 20, wis: 12, cha: 10 };

const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'daily', usageRaw: null,
  actionType: 'Move', attackType: 'Personal', rangeLine: null, keywords: [], className: 'Wizard', level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
});

describe('0.8.307 — a printed vertical move is not four squares along the floor', () => {
  it('Levitate compiles no horizontal move — 0.8.317 (round 2): it is a rise now (fix-0.8.317-altitude.test.ts)', () => {
    const out = compilePcPower(card({
      name: 'Levitate',
      effectLine: 'You can move 4 squares vertically and remain there, hovering above the ground. While aloft, you are unsteady, taking a -2 penalty to AC and Reflex defense. When the levitation ends, you descend to the ground without taking falling damage.',
    }), { level: 1, abilities: AB });
    assert.equal((out.def.effect ?? []).some(e => e.kind === 'move' || e.kind === 'shift' || e.kind === 'teleport'), false,
      'no walk is compiled from a vertical clause');
    // 0.8.307 reported the line; the engine models altitude since 0.8.317 (round 2), so it is a `rise` of 4 that
    // hovers and lands softly. The unsteadiness is still reported.
    const rise = (out.def.effect ?? []).find(e => e.kind === 'rise');
    assert.ok(rise && rise.kind === 'rise', JSON.stringify(out.def.effect));
    assert.equal(rise.squares, 4);
    assert.equal(rise.softLanding, true);
    assert.ok(out.notAutomated.some(x => /unsteady/i.test(x)), out.notAutomated.join(' | '));
  });

  it('"up to 3 squares up or down" is reported too (the sustain half)', () => {
    const out = compilePcPower(card({
      name: 'Levitate Sustain',
      effectLine: 'You move up to 3 squares up or down, and you hover there until the end of your next turn.',
    }), { level: 1, abilities: AB });
    assert.equal((out.def.effect ?? []).some(e => e.kind === 'move'), false);
    assert.ok(out.notAutomated.some(x => /3 squares up or down/i.test(x)), out.notAutomated.join(' | '));
  });

  it('an ordinary horizontal move still compiles', () => {
    const out = compilePcPower(card({
      name: 'Quick Step', effectLine: 'You move 4 squares.',
    }), { level: 1, abilities: AB });
    const move = (out.def.effect ?? []).find(e => e.kind === 'move');
    assert.ok(move, 'a plain move is untouched');
    assert.equal((move as { squares?: number }).squares, 4);
  });
});
