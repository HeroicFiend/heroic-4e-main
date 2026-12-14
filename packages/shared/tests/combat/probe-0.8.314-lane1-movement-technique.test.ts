/**
 * Lane 1 probe — additional OR_MOVE_SHAPE inputs from the lane brief (4) that
 * fix-0.8.314-movement-technique-or.test.ts does not exercise: a conditional alternative ("or, if bloodied"),
 * an "or teleport" pairing, a compound multi-subject "either" sentence, and a move-or-stand-up sentence.
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane1-movement-technique.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect } from '../../src/combat/index.js';

const MONK = { str: 14, con: 14, dex: 20, int: 10, wis: 16, cha: 10 };

function technique(name: string, effect: string, action = 'Minor Action'): PcPowerInput {
  return {
    id: 'pw-mt', name, usage: 'At-Will', usageRaw: 'At-Will', actionType: action,
    attackType: 'Personal', rangeLine: 'Personal', keywords: ['Full Discipline', 'Psionic'],
    className: 'Monk', level: 1, target: null, attackLine: null, hitLine: null, missLine: null,
    effectLine: effect, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility',
    ...stageLinesFrom({}),
  } as PcPowerInput;
}

const compile = (input: PcPowerInput) => compilePcPower(input, { level: 1, abilities: MONK, className: 'monk' });
const kinds = (fx: readonly Effect[] | undefined) => (fx ?? []).map(e => e.kind);

describe('0.8.314 lane 1 probe 4 — OR_MOVE_SHAPE against inputs the lane brief flags as risky', () => {
  it('"shift 2 squares or, if bloodied, 3 squares" is NOT claimed by the move-or-move shape', () => {
    // Both halves start with a bare distance, not a move VERB ("3 squares" has no "move"/"shift"/"teleport" of
    // its own) — OR_MOVE_SHAPE requires BOTH branches to open with a move verb, so this should fall to whatever
    // the grammar already did with it (report: automated or not, but NOT a two-branch move choice).
    const c = compile(technique('conditional distance', 'You shift 2 squares or, if you are bloodied, 3 squares.'));
    assert.equal(kinds(c.def.effect).includes('choose'), false,
      `must not be claimed as a move-or-move choice: ${JSON.stringify(c.def.effect)} / notAutomated: ${JSON.stringify(c.notAutomated)}`);
  });

  it('"shift 1 square or teleport 3 squares" IS claimed — both halves are lone move verbs', () => {
    const c = compile(technique('shift or teleport', 'You can shift 1 square or teleport 3 squares.'));
    assert.deepEqual(kinds(c.def.effect), ['choose'], JSON.stringify(c.def.effect));
    const choose = c.def.effect![0] as Extract<Effect, { kind: 'choose' }>;
    assert.deepEqual(choose.options?.map(o => o.then.map(e => e.kind)), [['shift'], ['teleport']]);
  });

  it('"Either you shift your speed, or each ally within 2 squares of you can shift 1 square" is still refused/reported, not silently split', () => {
    // EITHER_SUBJECT-prefixed compound sentence across two different actors; OR_MOVE_SHAPE requires ONE subject
    // for the whole sentence, so this must not be picked up as a clean two-branch choice either.
    const c = compile(technique('compound either', 'Either you shift your speed, or each ally within 2 squares of you can shift 1 square as a free action.'));
    assert.equal(kinds(c.def.effect).includes('choose'), false, JSON.stringify(c.def.effect));
  });

  it('"You move 2 squares or stand up" is reported: "stand up" is not a lone move verb', () => {
    const c = compile(technique('move or stand', 'You move 2 squares or stand up.'));
    assert.equal(kinds(c.def.effect).includes('choose'), false,
      `"stand up" does not start with a move verb, so this must not compile as a move choice: ${JSON.stringify(c.def.effect)}`);
  });
});
