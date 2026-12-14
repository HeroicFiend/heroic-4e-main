/**
 * GRIND wave 12 — `move.speedAndModes`: the MOVEMENT MODE the corpus does not spell the way the reader demanded
 * (GRIND.md; the ranking in coverage/grind-last.md puts `move.speedAndModes` twelfth, 368 elements / 420 notes).
 *
 * How the cluster was found: `w12-fam.mjs "move.speedAndModes"` — 320 notes, 289 elements, and the top groups are all
 * one sentence type: a fly/climb/swim/burrow/teleport speed granted for a while.
 *
 * Nothing new is asked of the engine. Every row lands in the `moveMode` effect the engine has had since S8a
 * (`mode: 'fly'|'climb'|'swim'|'burrow'|'teleport'|'hover'|'phasing'|'ignoreDifficultTerrain'`, `value?: number |
 * 'speed'`, `duration?`) or in the `insubstantial` / `phasing` ConditionKind the condition reader already makes.
 * What the grammar lacked was the SPELLING. The mode reader demanded three things at once —
 *
 *   1. the literal word "speed"        so bare `fly 6` / `fly 4 (…)` read as nothing at all;
 *   2. a VERB of its own               so a mode written as the second conjunct of someone else's verb
 *                                      ("you gain phasing AND A FLY SPEED OF 6") was invisible;
 *   3. a clock the reader knew         and "In this form, …" — the form's own clock with "while you are" left off —
 *                                      was not one, so the whole sentence fell out.
 *
 * Wave 10 established the first of these for defences: a joiner may stand in for the verb of a second conjunct. This
 * wave gives the mode reader the same, plus the two spellings above and the qualifier the compendium hangs in
 * brackets on a fly speed — `(hover, maximum altitude 2 squares)`, `(altitude limit 2, hover)`: `hover` is a SECOND
 * MODE, the altitude is a dimension the flat map does not model (`none.unmodeled`) and is reported.
 *
 * The conjunct fix has a fence of its own, and it is rule 3 below: a conjunct's subject belongs to the HEAD of the
 * sentence, so the match must NOT swallow the words before the joiner — the head has its own reader and its own
 * effect. Before that guard, "you gain phasing and a fly speed of 6" lost the phasing.
 *
 * What is deliberately NOT read (fence 1): a speed with the number LEADING — "equal to 2 + your speed" (Sky Talon).
 * `moveMode.value` is `number | 'speed'`; there is no third form, and the only thing the reader could say there is
 * the bare 2, a fly 2 where the card grants a fly 8. It stays a loud note. The number TRAILING ("equal to your speed
 * +2", Draconic Form) rounds to `'speed'` instead — that is W7 rule 7's own convention for the movement beside it
 * ("You move up to your speed -2" is `move squares:'speed'`), and this wave keeps one convention, not two. See
 * GRIND-LOG "Needs the engine".
 *
 * Probed on the compendium mirror with `sc2-probe.mjs`: Insect Plague, Black Harbinger, Draconic Form, Mantle of the
 * Astral Champion, Wayfarer's Step (plus a text dump of Haunting Form, Form of the Vengeful Storm, Thwart the Walls,
 * Sky Talon, Diving Fin, Treetop Lurker).
 *
 * Twelve rules, one row each, then two fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const TRAIT: EffectTextCtx = { who: 'trait', sourceLabel: 'Feature', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

/** Every mode this wave makes is granted to the creature the sentence is about — never to the target. */
function modes(r: ReturnType<typeof parseEffectText>) {
  return r.effects.filter((e) => e.kind === 'moveMode').map((e) => {
    assert.equal(e.who, 'self', JSON.stringify(e));
    return e;
  });
}

describe('GRIND w12 — the movement mode the corpus does not spell the reader\'s way', () => {
  it('rule 1: "In this form, …" is the form\'s own clock with "while you are" left off (Insect Plague)', () => {
    const r = parse('In this form, you gain a fly speed equal to your speed.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'fly', value: 'speed', duration: 'stance', who: 'self' }]);
  });

  it('rule 2: a bare mode and a number, with no word "speed" at all (Form of the Vengeful Storm)', () => {
    const r = parse('While you are in this form, you gain fly 4.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'fly', value: 4, duration: 'stance', who: 'self' }]);
  });

  it('rule 3: a mode as the SECOND CONJUNCT keeps the head\'s own effect (Black Harbinger)', () => {
    const r = parse('Until the end of the encounter, you gain phasing and a fly speed of 6, and you can hover.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [
      { kind: 'moveMode', mode: 'fly', value: 6, duration: 'encounter', who: 'self' },
      { kind: 'moveMode', mode: 'phasing', duration: 'encounter', who: 'self' },
      { kind: 'moveMode', mode: 'hover', duration: 'encounter', who: 'self' },
    ]);
  });

  it('rule 4: the conjunct with the clock at the END of the sentence instead of the start', () => {
    const r = parse('You gain phasing and a fly speed of 6 until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [
      { kind: 'moveMode', mode: 'fly', value: 6, duration: 'eont', who: 'self' },
      { kind: 'moveMode', mode: 'phasing', duration: 'eont', who: 'self' },
    ]);
  });

  it('rule 5: "(altitude limit 2, hover)" — hover is a second mode, the altitude is reported', () => {
    const r = parse('While you are in this form, you gain fly 4 (altitude limit 2, hover).');
    assert.deepEqual(r.notAutomated, ['altitude limit 2']);
    assert.deepEqual(modes(r), [
      { kind: 'moveMode', mode: 'fly', value: 4, duration: 'stance', who: 'self' },
      { kind: 'moveMode', mode: 'hover', duration: 'stance', who: 'self' },
    ]);
  });

  it('rule 6: "(hover, maximum altitude 2 squares)" — the same bracket said the other way round (Haunting Form)', () => {
    const r = parse('You gain fly 6 (hover, maximum altitude 2 squares) until the end of your next turn.');
    assert.deepEqual(r.notAutomated, ['maximum altitude 2 squares']);
    assert.deepEqual(modes(r), [
      { kind: 'moveMode', mode: 'fly', value: 6, duration: 'eont', who: 'self' },
      { kind: 'moveMode', mode: 'hover', duration: 'eont', who: 'self' },
    ]);
  });

  it('rule 7: "as an additional movement mode" names what the reader just made (Wayfarer\'s Step)', () => {
    const r = parse('You gain teleport 2 as an additional movement mode.', TRAIT);
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'teleport', value: 2, who: 'self' }]);
  });

  it('rule 8: "equal to your NORMAL speed" is the same value word (Mantle of the Astral Champion)', () => {
    const r = parse('You also gain a swim speed equal to your normal speed.', TRAIT);
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'swim', value: 'speed', who: 'self' }]);
  });

  it('rule 9: the form clock carries a mode and a skill bonus in one sentence (Treetop Lurker)', () => {
    const r = parse('In this form, you gain a climb speed equal to your speed and a +5 power bonus to Stealth checks.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'climb', value: 'speed', duration: 'stance', who: 'self' }]);
    const mod = r.effects.find((e) => e.kind === 'modifier');
    assert.ok(mod && mod.kind === 'modifier', JSON.stringify(r.effects));
    assert.equal(mod.duration, 'stance');
    assert.equal(mod.modifier.applies, 'skill');
  });

  it('rule 10: INSUBSTANTIAL is a head of the condition conjunct, and "gains" a verb for it (Thwart the Walls)', () => {
    const r = parse('You gain insubstantial and phasing until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [
      { kind: 'condition', condition: 'insubstantial', duration: 'eont', who: 'self' },
      { kind: 'condition', condition: 'phasing', duration: 'eont', who: 'self' },
    ]);
  });

  it('rule 11: "you ARE insubstantial" still reads once, and the new head adds no duplicate', () => {
    const r = parse('You are insubstantial until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{ kind: 'condition', condition: 'insubstantial', duration: 'eont', who: 'self' }]);
  });

  it('fence 1: "equal to 2 + your speed" is arithmetic moveMode.value cannot hold — loud, never a fly 2 (Sky Talon)', () => {
    const r = parse('In this form, you gain a fly speed equal to 2 + your speed.');
    assert.deepEqual(modes(r), []);
    assert.ok(r.notAutomated.some((n) => /2 \+ your speed/.test(n)), r.notAutomated.join(' | '));
  });

  it('rule 12: "equal to your speed +2" rounds to \'speed\', the way W7 rule 7 rounds the move beside it (Draconic Form)', () => {
    const r = parse('You gain a fly speed equal to your speed +2 until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(modes(r), [{ kind: 'moveMode', mode: 'fly', value: 'speed', duration: 'eont', who: 'self' }]);
  });

  it('fence 2: a mode on a POWER with no clock at all stays loud — the reader never invents one', () => {
    const r = parse('You gain a fly speed of 6.');
    assert.deepEqual(modes(r), []);
    assert.equal(r.notAutomated.length, 1, r.notAutomated.join(' | '));
    assert.match(r.notAutomated[0] ?? '', /no clock/);
  });
});
