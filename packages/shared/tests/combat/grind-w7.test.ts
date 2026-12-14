/**
 * GRIND wave 7 — `move.speedAndModes`: the EXCHANGE of two squares, and a mode scoped to the movement the card
 * just granted (GRIND.md; the ranking in coverage/grind-last.md — the family is 411 elements / 466 notes,
 * twelfth compendium-wide, and it is FLAT: `w5-scan.mjs move.speedAndModes` ranks its largest single shape at
 * three elements. `w6-scan.mjs "ignore(s)? difficult terrain|hover|swapping (positions|places)|float"` reads it
 * by CONCEPT instead and finds two clusters, ~19 solo notes, each one spelling of a shape the engine already has).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and `w7-text.mjs`: Dimension Switch, Touch
 * of Ruin, Avandra's Rescue, Windborne Step, Nomad's Rush — and then Eldritch Tactics, Dimensional Confusion,
 * Lunar Transposition, Violent Ubiquity, Fated Confrontation, Fate Exchange, Lightning Shift, Feeding the Doves,
 * Nomad's Pursuit, Blade Vault, Wind Through the Willows.
 *
 * Nothing new is asked of the engine. The exchange is `swapPlaces` (`engine/effects.ts:2228`), which already
 * moves both halves by teleport or by shift; the mode is `moveMode ignoreDifficultTerrain`, which
 * `geometry.ts:500` already reads at the moment a square is entered. Both were shapes the grammar had, in
 * spellings it did not: Windborne Step and Lightning Shift — move-action utilities whose ENTIRE point is
 * crossing broken ground — granted the shift and not the ignoring of it; Avandra's Rescue, a channel divinity
 * that pulls an ally out of harm's way, shifted the ally one square and left the cleric where it stood.
 *
 * Nine rules, one row each:
 *   1. "swapping PLACES" wherever "swapping positions" already read.
 *   2. The pair's own movement said between them and the swap is ONE exchange, not a move and an exchange.
 *   3. The partner named after the verb — "…, swapping places with the target".
 *   4. The pair named by the TARGET line — "Each target teleports, swapping positions".
 *   5. A partner phrase the reader lacked — "the primary target", "either the target or one ally adjacent to you".
 *   6. The movement scope is a CLOCK on the whole clause — "…during the shift", "During this move, …" — so the
 *      mode reads at all, and a bonus riding beside it lasts the movement instead of the encounter.
 *   7. The same scope clocks every mode, not only difficult terrain (phasing, a climb speed).
 *   8. The subject is the movement itself — "This movement ignores difficult terrain."
 *   9. The mode is lifted AHEAD of the move it was printed for, or it lands after the movement is over.
 *  10. A defense name ends on a WORD BOUNDARY — a false claim rule 6 uncovered, not one it made.
 *  11. A creature picked out by an attack it MAKES is a trigger head, not a swing — the second false claim
 *      rule 6 uncovered.
 * And the fences: a mode under a predicate the grammar cannot read still fails loud, and a shift-plus-slide is
 * not an exchange.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

describe('GRIND w7 — move.speedAndModes: the exchange, and a mode scoped to a movement', () => {
  it('rule 1: "swapping places" reads wherever "swapping positions" does (Touch of Ruin)', () => {
    assert.deepEqual(parse('You and the target teleport, swapping places.').effects,
      [{ kind: 'swapPlaces', mode: 'teleport' }]);
    assert.deepEqual(parse('You and the target teleport, swapping places.').notAutomated, []);
    // The spelling that already read is unchanged.
    assert.deepEqual(parse('You and the target swap places.').effects,
      [{ kind: 'swapPlaces', mode: 'shift' }]);
  });

  it('rule 2: the pair\'s own movement between them and the swap is one exchange (Avandra\'s Rescue)', () => {
    // Before: the "shift 1 square" read as a shift of the TARGET alone and "swapping positions" was a note, so
    // the ally moved a square and the cleric stayed put — the opposite of what the card does.
    assert.deepEqual(parse('You and the target each shift 1 square as a free action, swapping positions.').effects,
      [{ kind: 'swapPlaces', mode: 'shift' }]);
    // Dimensional Confusion — the same shape by teleport, and the sentence after it still reads on its own.
    const dc = parse('You and the target each teleport up to 5 squares, swapping positions. If the target is an enemy, it grants combat advantage until the end of your turn.');
    assert.deepEqual(dc.effects[0], { kind: 'swapPlaces', mode: 'teleport' });
    // The movement is covered by the exchange, never emitted twice.
    assert.ok(!dc.effects.some(e => e.kind === 'teleport' || e.kind === 'shift'));
  });

  it('rule 3: the partner named after the verb (Lunar Transposition)', () => {
    assert.deepEqual(parse('You can teleport up to 10 squares, swapping places with the target.').effects,
      [{ kind: 'swapPlaces', mode: 'teleport' }]);
    assert.deepEqual(parse('You can teleport up to 10 squares, swapping places with the target.').notAutomated, []);
  });

  it('rule 4: the pair named by the target line (Dimension Switch, Eldritch Tactics, Fate Exchange)', () => {
    // Dimension Switch's Target is "You and one ally in the burst": the sentence names no partner because the
    // Target line does, so the ally is the half the actor exchanges with.
    assert.deepEqual(parse('Each target teleports, swapping positions.').effects,
      [{ kind: 'swapPlaces', with: 'ally', mode: 'teleport' }]);
    assert.deepEqual(parse('The targets teleport, swapping positions.').effects,
      [{ kind: 'swapPlaces', with: 'ally', mode: 'teleport' }]);
  });

  it('rule 5: partner phrases the reader lacked (Fated Confrontation, Violent Ubiquity)', () => {
    assert.deepEqual(parse('You teleport yourself and the primary target, swapping positions.').effects,
      [{ kind: 'swapPlaces', mode: 'teleport' }]);
    // "either the target OR one ally adjacent to you" is a choice the grammar has no shape for; it takes the
    // first branch, the target, as waves 4 and 6 did with the alternations they met.
    assert.deepEqual(parse('You teleport yourself and either the target or one ally adjacent to you, swapping positions.').effects,
      [{ kind: 'swapPlaces', mode: 'teleport' }]);
  });

  it('rules 6 and 9: a mode scoped to the shift takes this turn\'s clock, ahead of the shift (Windborne Step)', () => {
    // The scope IS the clock — the movement happens on this turn. And the mode is lifted AHEAD of the shift it
    // was printed for: `geometry.ts:500` reads the trait as each square is entered, so a condition applied
    // after the shift resolved would change nothing at all.
    assert.deepEqual(parse('You shift 2 squares. You ignore difficult terrain during the shift.').effects,
      [{ kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'thisTurn', who: 'self' },
        { kind: 'shift', squares: 2, who: 'self' }]);
    assert.deepEqual(parse('You shift 2 squares. You ignore difficult terrain during the shift.').notAutomated, []);
    // Lightning Shift — the same, with the speed as the count.
    assert.deepEqual(parse('You shift your speed. You ignore difficult terrain during the shift.').effects,
      [{ kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'thisTurn', who: 'self' },
        { kind: 'shift', squares: 'speed', who: 'self' }]);
  });

  it('rule 6, continued: the scope clocks the WHOLE clause (Graceful Step, Nomad\'s Rush)', () => {
    // 0.8.330: the "+ 4" rides the move (`plus`) — it had been dropped in silence.
    assert.deepEqual(parse('You move up to your speed + 4. During this move, you ignore difficult terrain.').effects,
      [{ kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'thisTurn', who: 'self' },
        { kind: 'move', squares: 'speed', plus: 4, who: 'self' }]);
    assert.deepEqual(parse('You move your speed + 2. During this movement, you ignore difficult terrain.').notAutomated, []);
    // Graceful Step: the skill bonus riding beside the mode is the MOVEMENT's, not the encounter's — wave 1's
    // "a power's unclocked skill bonus lasts the encounter" is the fallback for a clause with no clock at all,
    // and this clause has one.
    const gs = parse('You shift your speed. During this movement, you ignore difficult terrain and gain a +5 bonus to Acrobatics checks and Athletics checks.');
    assert.deepEqual(gs.notAutomated, []);
    assert.deepEqual(gs.effects.filter(e => e.kind === 'modifier').map(e => [(e as { modifier: { skill?: string } }).modifier.skill, (e as { duration?: unknown }).duration]),
      [['Acrobatics', 'thisTurn'], ['Athletics', 'thisTurn']]);
  });

  it('rule 7: the scope clocks every mode, not only difficult terrain (Mist Walk, Acrobat\'s Trick)', () => {
    assert.deepEqual(parse('You shift 6 squares, and you gain phasing during the shift.').effects,
      [{ kind: 'moveMode', mode: 'phasing', duration: 'thisTurn', who: 'self' },
        { kind: 'shift', squares: 6, who: 'self' }]);
    assert.deepEqual(parse('You move up to your speed -2. During this move, you have a climb speed equal to your speed -2.').effects,
      [{ kind: 'moveMode', mode: 'climb', value: 'speed', duration: 'thisTurn', who: 'self' },
        { kind: 'move', squares: 'speed', who: 'self' }]);
  });

  it('rule 10: a defense name ends on a word boundary (the false claim rule 6 uncovered)', () => {
    // "+5 bonus to ACROBATICS checks" had matched the defence reader at "Ac" and granted a bonus to Armour
    // Class. The reader requires a clock, so the claim was out of reach until rule 6 gave that clause one.
    assert.ok(!parse('You gain a +5 bonus to Acrobatics checks until the end of your next turn.')
      .effects.some(e => e.kind === 'defenseBonus'));
    // The defenses the reader is for are unchanged.
    assert.deepEqual(parse('The target gains a +2 power bonus to AC and Reflex until the end of your next turn.').effects,
      [{ kind: 'defenseBonus', value: 2, which: ['ac', 'ref'], duration: 'eont', who: 'target' }]);
  });

  it('rule 8: the subject is the movement itself (Nomad\'s Pursuit)', () => {
    const out = parse('This movement ignores difficult terrain.');
    assert.deepEqual(out.effects,
      [{ kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'thisTurn', who: 'self' }]);
    assert.deepEqual(out.notAutomated, []);
  });

  it('rule 11: a creature picked out by an attack it MAKES is a trigger, not a swing (Guardian Dash)', () => {
    // "Each enemy THAT MAKES an opportunity attack against you … is knocked prone" had compiled to an opportunity
    // basic attack by the actor with the prone dropped — a false claim reachable only behind the resist note
    // rule 6's clock cleared, so the fence ships with the clock. The subject is unreadable too, so the whole
    // clause fails loud rather than knocking the actor down.
    const gd = parse('Each enemy that makes an opportunity attack against you during this movement is knocked prone.');
    assert.deepEqual(gd.effects, []);
    assert.ok(gd.notAutomated.some(n => /trigger, not an effect/i.test(n)));
    // A grant is still a grant: the relative pronoun is what marks the filter.
    assert.deepEqual(parse('One ally adjacent to the target can make an opportunity attack against it.').effects,
      [{ kind: 'usePower', power: '$mba', who: 'target', by: 'ally', opportunity: true }]);
  });

  it('the fences: an unread predicate still fails loud, and a shift-plus-slide is not an exchange', () => {
    // Blade Vault — "If you are trained in Athletics" is a predicate the grammar has no leaf for, so the whole
    // clause is still a note rather than a mode granted to everyone.
    const bv = parse('Before the attack, you can shift 2 squares. If you are trained in Athletics, ignore difficult terrain during the shift.');
    assert.ok(!bv.effects.some(e => e.kind === 'moveMode'));
    assert.ok(bv.notAutomated.some(n => /difficult terrain/i.test(n)));
    // Wind Through the Willows — the actor shifts and the target is SLID. A slide is a forced move the engine
    // fires triggers on; `swapPlaces` moves both halves willingly, so the sentence keeps failing loud.
    const ww = parse('You shift 1 square and slide the target 1 square, swapping places.');
    assert.ok(!ww.effects.some(e => e.kind === 'swapPlaces'));
    assert.ok(ww.notAutomated.some(n => /swapping places/i.test(n)));
    // A mode with no clock and no movement scope is still reported, never guessed.
    assert.ok(parse('You gain a fly speed of 6.').notAutomated.some(n => /no clock/i.test(n)));
  });
});
