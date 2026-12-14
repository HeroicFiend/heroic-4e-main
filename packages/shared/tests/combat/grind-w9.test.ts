/**
 * GRIND wave 9 — `condition.endOrTransfer` / `modifier.permanentScoped`: the SAVE MODIFIER in the corpus's other
 * spellings (GRIND.md; the ranking in coverage/grind-last.md). `w8-scan.mjs` puts savingThrow at the head of the
 * concept table — 205 elements one rule-set away, 197 spellings — and a new tool, `scripts/qa-tmp/w9-notes.mjs`,
 * which regroups every unautomated note across powers and features/feats by normalised text, narrows that to the
 * one shape the engine has carried since S6: `saveModifier`, the penalty or bonus a card hangs on the very effect
 * it just applied (`engine/effects.ts` picks the newest save-ends effect from this actor).
 *
 * Nothing new is asked of the engine. The w1 rule read one spelling — "saving throws made to end THE EFFECT take a
 * -2 penalty" — and required a determiner before "saving throws", which the corpus almost never writes. So a
 * cleric's Tendrils of the Fate Weaver ("The target takes a -5 penalty to saving throws against this effect"), a
 * rogue's Immobilizing Strike, a warlord's Vengeful Storm Attack and an ardent's Detach Mind all failed loud on a
 * sentence whose effect shape was already live.
 *
 * Probed on the compendium mirror with `sc2-probe.mjs` and `w9-ptext.mjs`: Plundering Smite, Sharp Retort,
 * Instant Friends, Thunder Hammer, Immobilizing Strike, Detach Mind — then Tendrils of the Fate Weaver,
 * Vengeful Storm Attack, Crisis of Breath, Persistent Poison, Stolen Vigor, Crushing Anger, Control the Field,
 * Draining Poison.
 *
 * Ten rules, one row each:
 *   1. The determiner before "saving throws" is OPTIONAL — the corpus's commonest spelling has none.
 *   2. The bonus may be TYPED: "a +2 power bonus", "a +2 item bonus".
 *   3. What the save is against may be ONGOING DAMAGE, not an "effect".
 *   4. …or a CONDITION ("a -2 penalty to saving throws to end this condition").
 *   5. …or PLURAL ("Saving throws against these effects take a -5 penalty").
 *   6. …or a quantifier over a list ("against any of those conditions").
 *   7. The once-only form takes the "to end" joiner as well as "against".
 *   8. The once-only form takes the widened scope ("its first saving throw against this ongoing damage").
 *   9. An automatic failure may name the save bare ("The target fails the saving throw").
 *  10. A GATE is carried where the grammar reads it (the `when` wrapper) and REPORTED where it does not — the S6
 *      partial the file has had since w1, so no card quietly turns a conditional penalty into a standing one.
 * And the fence: the w1 spellings are unchanged.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

describe('GRIND w9 — the save modifier in the corpus\'s other spellings', () => {
  it('rule 1: no determiner before "saving throws" (Tendrils of the Fate Weaver, Dismissal, Cascade of Fear)', () => {
    const r = parse('The target takes a -5 penalty to saving throws against this effect.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -5, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 2: the bonus may be typed — "a +2 power bonus" (Detach Mind, Ode to Sacrifice)', () => {
    const r = parse('The target gains a +4 power bonus to saving throws against that effect.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: 4, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 3: the save is against ONGOING DAMAGE, not an "effect" (Plundering Smite, Moilian Flames)', () => {
    const r = parse('The target takes a -2 penalty to saving throws against this ongoing damage.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -2, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
    // Draining Poison names the damage type inside the phrase.
    assert.deepEqual(parse('The target takes a -4 penalty to saving throws against the ongoing poison damage.').effects,
      [{ kind: 'saveModifier', value: -4, who: 'target' }]);
  });

  it('rule 4: …or a CONDITION (Vengeful Storm Attack)', () => {
    const r = parse('The target takes a -2 penalty to saving throws to end this condition.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -2, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 5: the subject-first form with a PLURAL scope (Immobilizing Strike)', () => {
    const r = parse('Saving throws against these effects take a -5 penalty.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -5, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 6: a quantifier over a list of conditions (Thunder Hammer, Ruthless Injury)', () => {
    const r = parse('That target takes a -2 penalty to saving throws against any of those conditions.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -2, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 7: the once-only form takes the "to end" joiner (Detach Mind)', () => {
    const r = parse('The target gains a +2 power bonus to his or her next saving throw to end that effect.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: 2, once: true, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 8: the once-only form takes the widened scope (Crisis of Breath)', () => {
    const r = parse('The target takes a -4 penalty to its first saving throw against this ongoing damage.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', value: -4, once: true, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 9: an automatic failure may name the save bare (Persistent Poison)', () => {
    const r = parse('The target fails the saving throw.');
    assert.deepEqual(r.effects, [{ kind: 'saveModifier', failNext: true, who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 10: a GATE is carried or fails loud — never silently dropped (Stolen Vigor, Draining Poison, Poisoned Dagger)', () => {
    // A positional gate the grammar already reads becomes the `when` wrapper the shape sits inside.
    assert.deepEqual(parse('While the target is adjacent to you, it takes a -2 penalty to saving throws against this effect.').effects,
      [{ kind: 'when', predicate: { kind: 'range', is: 'adjacent' }, then: [{ kind: 'saveModifier', value: -2, who: 'target' }] }]);
    assert.deepEqual(parse('While the target is within 2 squares of you, it takes a -2 penalty to saving throws to end this effect.').effects,
      [{ kind: 'when', predicate: { kind: 'target.within', squares: 2 }, then: [{ kind: 'saveModifier', value: -2, who: 'target' }] }]);
    // One it cannot stays the S6 PARTIAL the file has had since w1: the modifier lands, the gate is REPORTED, and
    // the element stays noted, so no card claims a conditional penalty as a standing one without saying so.
    for (const text of [
      'The first time the target takes the ongoing poison damage, it takes a -4 penalty to its next saving throw against the ongoing damage.',
      "If you deliver an assassin poison with this attack, the target takes a -4 penalty to its first saving throw against the poison's effect.",
    ]) {
      const r = parse(text);
      assert.ok(r.notAutomated.length > 0, `gate not reported: ${text}`);
    }
  });

  it('the fence: the w1 spellings are unchanged', () => {
    assert.deepEqual(parse('Saving throws made to end the effect take a -2 penalty.').effects,
      [{ kind: 'saveModifier', value: -2, who: 'target' }]);
    assert.deepEqual(parse('The target takes a -2 penalty to its next saving throw against this effect.').effects,
      [{ kind: 'saveModifier', value: -2, once: true, who: 'target' }]);
    assert.deepEqual(parse('The target fails its next saving throw against this effect.').effects,
      [{ kind: 'saveModifier', failNext: true, who: 'target' }]);
  });
});
