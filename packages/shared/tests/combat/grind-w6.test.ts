/**
 * GRIND wave 6 — `resource.actionEconomy`: STANDING UP, the act and the permission to take it as an action
 * (GRIND.md; the ranking in coverage/grind-last.md — the family is 497 elements / 519 notes, third
 * compendium-wide, and it is FLAT: `w5-scan.mjs resource.actionEconomy` ranks its largest single shape at
 * three elements. `w6-scan.mjs "stands? up|no longer prone"` reads the family the other way — by concept —
 * and finds 32 solo notes across it and six other families, all of them one verb the grammar never read).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and `w6-text.mjs`: Spring Up, Agile
 * Recovery, Anchor the Line, Foretold Death, Get Up!, Elegy of the Undefeated, Earthen Reversal, Battle Lust,
 * Touch of Hope, Rousing Call, Impatient Strike (Augment 1), Spirit of the Great Cat, Primal Storm Attack,
 * Mountain Stance Strike, Keep It Down.
 *
 * Nothing new is asked of the engine. Standing up is the end of the prone condition — `endEffects` with
 * `which: ['prone']`, which `engine/effects.ts:2576` already removes by kind — and it is a no-op on a creature
 * that is not prone, exactly as the rules say. Before this wave NO spelling of the verb was read at all: Get
 * Up!, a fighter utility whose whole point is helping a fallen comrade, healed the ally and left it on the
 * floor; Agile Recovery and Spring Up did nothing whatsoever.
 *
 * Seven rules, one row each:
 *   1. The bare act — "You stand up." / "The target stands up" / "stand up from being prone".
 *   2. The permission with no clock is the act now — "you can stand up as a free action", "can THEN stand up".
 *   3. "He or she" alone is the creature the card is about (the compendium's ungendered pronoun).
 *   4. A subjectless continuation takes the subject of the clause before it in the line.
 *   5. The subject's "prone" filter is the act's own precondition, so the who grammar reads the noun behind it.
 *   6. A compound subject — "You AND each ally in the burst" — stands both halves up.
 *   7. Under a clock the permission is a `grantedAction` whose body is the stand-up (the existing rule, which
 *      could not fire while the body read as nothing).
 * And the fences: a DENIAL is not an act, and a stand-up named by a trigger or a condition head is a moment,
 * never a stand-up this card performs.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

describe('GRIND w6 — resource.actionEconomy: standing up', () => {
  it('rule 1: the bare act is the end of prone (Spring Up, Agile Recovery, Anchor the Line)', () => {
    assert.deepEqual(parse('You stand up.').effects,
      [{ kind: 'endEffects', which: ['prone'], who: 'self' }]);
    // Anchor the Line: the slide already read, the stand-up was a note beside it.
    assert.deepEqual(parse('The target stands up, or you slide the target 1 square.').effects,
      [{ kind: 'endEffects', which: ['prone'], who: 'target' },
        { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }]);
    assert.deepEqual(parse('You stand up.').notAutomated, []);
  });

  it('rule 2: with no clock the permission is the act now (Battle Lust, Elegy of the Undefeated)', () => {
    // Battle Lust — the surge already read; "and you can stand up as a free action" did not.
    assert.deepEqual(parse('You spend a healing surge, and you can stand up as a free action.').effects,
      [{ kind: 'heal', surge: true, who: 'self' },
        { kind: 'endEffects', which: ['prone'], who: 'self' }]);
    assert.deepEqual(parse('The target can then stand up as a free action.').effects,
      [{ kind: 'endEffects', which: ['prone'], who: 'target' }]);
  });

  it('rule 3: "he or she" alone is the creature the card is about (Get Up!)', () => {
    // Get Up!'s Target line is "One dying ally": the surge spend read, the pronoun did not.
    assert.deepEqual(parse('The target can spend a healing surge. He or she can then stand up as a free action.').effects,
      [{ kind: 'heal', surge: true, who: 'target' },
        { kind: 'endEffects', which: ['prone'], who: 'target' }]);
    // Only the bare pronoun: inside a longer phrase the noun before it has already decided the subject, and
    // the possessive "his or her" is never a subject at all.
    assert.deepEqual(parse('The target regains hit points equal to his or her healing surge value.').effects,
      [{ kind: 'heal', surge: true, noSurgeSpent: true, who: 'target' }]);
  });

  it('rule 4: a subjectless continuation takes the subject before it (Touch of Hope, Foretold Death)', () => {
    // Touch of Hope: "and can stand up" carries the target named one clause earlier.
    assert.deepEqual(parse('The target also regains hit points equal to his or her healing surge value and can stand up as a free action.').effects,
      [{ kind: 'heal', surge: true, noSurgeSpent: true, who: 'target' },
        { kind: 'endEffects', which: ['prone'], who: 'target' }]);
    // Foretold Death: a list of the actor's own acts, so the last item is the actor's too.
    assert.deepEqual(parse('You move your speed, shift 1 square, or stand up from being prone.').effects,
      [{ kind: 'move', squares: 'speed', who: 'self' },
        { kind: 'shift', squares: 1, who: 'self' },
        { kind: 'endEffects', which: ['prone'], who: 'self' }]);
  });

  it('rule 5: the subject\'s "prone" filter is the act\'s own precondition (Rousing Call)', () => {
    // "each PRONE ally within 5 squares of you" is every ally within 5 squares — standing up a creature that is
    // not prone does nothing. Without the strip the who grammar could not see the noun and narrowed a radius
    // to a single ally.
    assert.deepEqual(parse('Each unconscious or dying ally within 5 squares of you can make a saving throw and each prone ally within 5 squares of you can take the stand up action as a free action.').effects,
      [{ kind: 'save', who: 'ally' },
        { kind: 'endEffects', which: ['prone'], who: 'eachAllyWithin5' }]);
    // The article left off entirely is still every one of them (Spirit of the Great Cat).
    assert.deepEqual(parse('Allies within 5 squares of you gain a +2 power bonus to attack rolls until the end of your next turn.').effects,
      [{ kind: 'attackBonus', value: 2, duration: 'eont', who: 'eachAllyWithin5' }]);
  });

  it('rule 6: a compound subject stands both halves up (Earthen Reversal)', () => {
    // The actor is not inside an area burst placed away from it, so the ally scope alone would leave it prone.
    assert.deepEqual(parse('You and each ally in the burst can stand up as a free action.').effects,
      [{ kind: 'endEffects', which: ['prone'], who: 'self' },
        { kind: 'endEffects', which: ['prone'], who: 'eachAllyInArea' }]);
    assert.deepEqual(parse('Each ally adjacent to you can stand up as a free action.').effects,
      [{ kind: 'endEffects', which: ['prone'], who: 'eachAdjacentAlly' }]);
  });

  it('rule 7: under a clock the permission is a granted action (Spirit of the Great Cat)', () => {
    const out = parse('Until the end of the encounter, one ally within 5 squares of you can stand up as a minor action.');
    assert.deepEqual(out.effects, [{
      kind: 'grantedAction', action: 'minor',
      effects: [{ kind: 'endEffects', which: ['prone'], who: 'self' }],
      duration: 'encounter', who: 'oneAllyWithin5',
    }]);
    assert.deepEqual(out.notAutomated, []);
  });

  it('the fences: a denial is not an act, and a trigger head is a moment', () => {
    // Primal Storm Attack — the restriction rule owns it; nobody stands up.
    const denied = parse('The target cannot stand up during its current turn.');
    assert.ok(!denied.effects.some(e => e.kind === 'endEffects'));
    // Wolf Trip's "cannot stand up until it begins a move action" — still a denial, still no act.
    assert.ok(!parse('The target cannot stand up until it begins a move action not adjacent to your beast companion.')
      .effects.some(e => e.kind === 'endEffects'));
    // Mountain Stance Strike — the head is the moment, and it still fails loud rather than standing anyone up.
    const cond = parse('If the target stands up before the end of your next turn, it takes 5 damage.');
    assert.ok(!cond.effects.some(e => e.kind === 'endEffects'));
    assert.ok(cond.notAutomated.some(n => /stands up/i.test(n)));
    // Keep It Down — a trigger inside the sentence is not an act either.
    const trig = parse('Until the end of your next turn, the target provokes opportunity attacks whenever it stands up.');
    assert.ok(!trig.effects.some(e => e.kind === 'endEffects'));
  });
});
