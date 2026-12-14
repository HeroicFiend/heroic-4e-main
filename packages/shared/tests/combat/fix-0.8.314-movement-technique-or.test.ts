/**
 * 0.8.314 — report #3: Fallen Needle's Movement Technique reads "Minor Action — Effect: You shift 1 square
 * or move 3 squares", and the delve let the monk take BOTH (seq "Draemond chooses
 * where to shift (Fallen Needle [Movement Technique], 1 square)" followed by "…chooses where to move (… 3
 * squares)" on the same use).
 *
 * Root cause: pass69's either/or reader (GAP-7) only claims a sentence that prints the word "either". The book
 * does not always print it — "You shift 1 square or move 3 squares" is the same choice — so the sentence
 * compiled to a `shift` and a `move` as unconditional siblings and the engine applied both.
 *
 * The new shape is deliberately narrow: an "or" between two clauses is read as a choice ONLY when both halves
 * compile to exactly one movement each. Everything else falls through to the grammar unchanged, because an "or"
 * in the middle of a value phrase or between a move and a rider is not this shape.
 *
 * Contract: ENGINE-SEMANTICS.md (S6 `choose` / the printed either-or adjudication) — the shape now covers an
 * "or" between two moves with no "either" in front of it. The runtime is untouched: a seated player still gets
 * the `chooseEffect` window and every automatic path still takes the first printed branch.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.314-movement-technique-or.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect } from '../../src/combat/index.js';

const MONK = { str: 14, con: 14, dex: 20, int: 10, wis: 16, cha: 10 };

/** The sub-power the compendium carries beside a Full Discipline card ('<Parent> [Movement Technique]'). */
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

describe('0.8.314 — "shift 1 square OR move 3 squares" is a choice, not two moves (report #3)', () => {
  it("Fallen Needle's technique offers the two printed halves and applies one", () => {
    // PRINTED (prod a56d237d, ID_FMP_POWER_13220): "You shift 1 square or move 3 squares."
    const c = compile(technique('Fallen Needle [Movement Technique]', 'You shift 1 square or move 3 squares.'));
    assert.deepEqual(c.notAutomated, []);
    assert.deepEqual(kinds(c.def.effect), ['choose'], JSON.stringify(c.def.effect));
    const choose = c.def.effect![0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(choose.who, 'self');
    assert.deepEqual(choose.options?.map(o => o.label), ['shift 1 square', 'move 3 squares']);
    assert.deepEqual(choose.options?.map(o => o.then.map(e => e.kind)), [['shift'], ['move']]);
    assert.deepEqual(choose.options?.[0].then[0], { kind: 'shift', squares: 1, who: 'self' });
    assert.deepEqual(choose.options?.[1].then[0], { kind: 'move', squares: 3, who: 'self' });
  });

  it('Gentle Rainfall prints the same sentence and reads the same way', () => {
    // PRINTED (prod d69907b0): "You shift 1 square or move 3 squares." — the shape is general, not one card.
    const c = compile(technique('Gentle Rainfall [Movement Technique]', 'You shift 1 square or move 3 squares.'));
    assert.deepEqual(kinds(c.def.effect), ['choose']);
  });

  it('a technique that prints two moves in SEQUENCE still takes both', () => {
    // "then", not "or": the second move follows the first, and nothing is offered.
    const c = compile(technique('sequence', 'You shift 1 square, then move 3 squares.'));
    assert.deepEqual(kinds(c.def.effect), ['shift', 'move'], JSON.stringify(c.def.effect));
  });

  it('the techniques that print one move and a rider are untouched', () => {
    // PRINTED (prod 53baff3d) Balance Restored — a shift and a separate sentence; no "or" in sight.
    const balance = compile(technique('Balance Restored [Movement Technique]',
      'You shift 1 square. The next time an adjacent enemy hits you before the start of your next turn, you can knock that enemy prone after the attack is resolved.',
      'Move Action'));
    assert.equal(kinds(balance.def.effect).includes('choose'), false);
    assert.equal(kinds(balance.def.effect)[0], 'shift');
    // PRINTED (prod adde34c3) Eternal Mountain — resistance and a shift, both taken.
    const mountain = compile(technique('Eternal Mountain [Movement Technique]',
      'You gain resistance to all damage equal to your Strength modifier until the end of your next turn. In addition, you shift 2 squares.',
      'Move Action'));
    assert.deepEqual(kinds(mountain.def.effect), ['resist', 'shift']);
  });

  it('an "or" that is not two moves is left to the grammar exactly as it read before', () => {
    // A value phrase: the "or" belongs inside the distance, not between two branches.
    const value = compile(technique('value phrase', 'You shift 2 squares or 3 squares.'));
    assert.equal(kinds(value.def.effect).includes('choose'), false, JSON.stringify(value.def.effect));
    // A move beside something that is not a move: not this shape (the "either" reader still owns those).
    const mixed = compile(technique('mixed', 'You shift 1 square or gain 5 temporary hit points.'));
    assert.equal(kinds(mixed.def.effect).includes('choose'), false, JSON.stringify(mixed.def.effect));
    // Delaying Strike (pass45's compound fixture): "Either you shift your speed, or each ally within 2 squares
    // of you can shift one-half his or her speed as a free action." Two movements, but the second belongs to
    // somebody else and hangs on a free action — the grammar refuses the whole sentence and says so, and this
    // shape must not talk it into a tidy two-branch choice.
    const compound = compile(technique('Delaying Strike',
      'Either you shift your speed, or each ally within 2 squares of you can shift one-half his or her speed as a free action.'));
    assert.deepEqual(compound.def.effect, []);
    assert.equal(compound.notAutomated.length, 1, JSON.stringify(compound.notAutomated));
  });

  it('the permissive "can" / "may" the book puts in front of the choice does not hide it', () => {
    // Review round: the shape wanted the move verb immediately after the subject, so the spelling the book
    // uses just as often — "You CAN shift 1 square or move 3 squares" — still applied both halves.
    for (const line of [
      'You can shift 1 square or move 3 squares.',
      'You may shift 1 square or move 3 squares.',
      'You can shift 1 square or teleport 3 squares.',
    ]) {
      const c = compile(technique('permissive', line));
      assert.deepEqual(kinds(c.def.effect), ['choose'], `${line} -> ${JSON.stringify(c.def.effect)}`);
    }
    // "cannot" is not "can": nothing here claims a negation.
    const no = compile(technique('negated', 'You cannot shift 1 square or move 3 squares.'));
    assert.equal(kinds(no.def.effect).includes('choose'), false, JSON.stringify(no.def.effect));
  });

  it('a sentence of the shape whose halves are NOT one move apiece is reported, never applied twice', () => {
    // Review round: the residue used to fall back to the grammar, which applied every half — the very defect.
    // A three-way alternative: the grammar has two branches to give and the sentence prints three.
    const three = compile(technique('three-way', 'You shift 1 square, move 3 squares, or teleport 2 squares.'));
    assert.deepEqual(three.def.effect, []);
    assert.equal(three.notAutomated.length, 1, JSON.stringify(three.notAutomated));
    // A rider hanging off one branch: taking the move must not also hand over the temporary hit points.
    const rider = compile(technique('trailing', 'You shift 1 square or move 3 squares, and you gain 5 temporary hit points.'));
    assert.deepEqual(rider.def.effect, []);
    assert.equal(rider.notAutomated.length, 1, JSON.stringify(rider.notAutomated));
    assert.match(rider.notAutomated[0], /temporary hit points/);
  });

  it('a Hit-line choice that moves the TARGET belongs to the target seat', () => {
    // 0.8.312's precedent (schema 75, Iron Resurgence): `decider: 'target'` opens the window for the target's
    // seat. A self-move keeps the default, which is the actor's.
    const hit = compile({ ...technique('target move', 'x'), effectLine: null, hitLine: 'The target shifts 1 square or moves 3 squares.' });
    const c = (hit.def.hit ?? []).find(e => e.kind === 'choose') as Extract<Effect, { kind: 'choose' }> | undefined;
    assert.ok(c, JSON.stringify(hit.def.hit));
    assert.equal(c.who, 'target');
    assert.equal(c.decider, 'target');
    const mine = compile(technique('self move', 'You shift 1 square or move 3 squares.'));
    assert.equal((mine.def.effect![0] as Extract<Effect, { kind: 'choose' }>).decider, undefined);
  });

  it('the printed "either" shape still compiles the way pass69 left it', () => {
    const cmd = compile({
      ...technique('Command', 'x'),
      effectLine: null,
      hitLine: 'In addition, you can either slide the target a number of squares up to 3 + your Charisma modifier or knock the target prone.',
    });
    assert.equal(kinds(cmd.def.hit).includes('choose'), true, JSON.stringify(cmd.def.hit));
  });
});
