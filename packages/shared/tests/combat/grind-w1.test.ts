/**
 * GRIND wave 1 — `modifier.permanentScoped`, the skill slice (GRIND.md; the ranking in
 * coverage/grind-last.md put the family fourth at 1,034 elements, of which 207 notes on 195 elements name a skill).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs`: True Seeing, Float, Gaseous Form,
 * Mantle of Clarity, Bahamut's Voice, Panther Ancestors, Eyes of the Hawk, Tiger's Leap, Double Take, Back on Target.
 *
 * Five rules, one row each:
 *   1. A POWER's skill-check bonus with no printed clock lasts the encounter (the reader dropped it: `modDur` was
 *      null and the clause fell through to a note). A FEATURE's is standing, not timed — it still fails loud.
 *   2. The purpose a skill bonus names ("to jump", "to convince others…") is the seat's manual toggle on the
 *      modifier, the way `parseStandingModifier` already reads a feature's "Athletics checks to jump".
 *   3. "any monster knowledge skill check" is a skill bonus the seat toggles (the check is one of four skills).
 *   4. A comma-separated skill list takes its "equal to your Wisdom modifier" value before the grammar runs.
 *   5. The Oxford joiner in a skill list ("Bluff, Diplomacy, or Intimidate check") no longer stops at the comma.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, parseStandingModifier } from '../../src/combat/effectText.js';
import { substituteAbilityCounts } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Effect, Modifier } from '../../src/combat/types.js';

const ABIL = { str: 16, con: 14, dex: 14, int: 12, wis: 16, cha: 18 } as Record<AbilityKey, number>;

const mods = (text: string, who: 'effect' | 'trait' = 'effect'): Array<Extract<Effect, { kind: 'modifier' }>> =>
  parseEffectText(text, { who, sourceLabel: 'w1' }).effects
    .filter((e): e is Extract<Effect, { kind: 'modifier' }> => e.kind === 'modifier');
const notes = (text: string, who: 'effect' | 'trait' = 'effect'): string[] =>
  parseEffectText(text, { who, sourceLabel: 'w1' }).notAutomated;
const standing = (text: string): Modifier[] | null =>
  parseStandingModifier(substituteAbilityCounts(text, ABIL, 3), { source: 'w1', level: 3, abilities: ABIL })?.modifiers ?? null;

describe('GRIND w1 — the skill-check bonus', () => {
  it('rule 1: a power\'s unclocked skill bonus lasts the encounter (True Seeing)', () => {
    const fx = mods('You also gain a +5 power bonus to Insight checks and Perception checks.');
    assert.equal(fx.length, 2);
    assert.deepEqual(fx.map(e => e.modifier.skill), ['Insight', 'Perception']);
    for (const e of fx) {
      assert.equal(e.modifier.applies, 'skill');
      assert.equal(e.modifier.type, 'power');
      assert.equal(e.modifier.value, 5);
      assert.equal(e.duration, 'encounter');
      assert.equal(e.who, 'self');
    }
    assert.deepEqual(notes('You also gain a +5 power bonus to Insight checks and Perception checks.'), []);
  });

  it('rule 1: Gaseous Form\'s +10 to Stealth, and Float\'s +3, read the same way', () => {
    for (const [text, value] of [['You gain a +10 power bonus to Stealth checks.', 10], ['You also gain a +3 bonus to Stealth checks.', 3]] as const) {
      const fx = mods(text);
      assert.equal(fx.length, 1, text);
      assert.equal(fx[0].modifier.skill, 'Stealth');
      assert.equal(fx[0].modifier.value, value);
      assert.equal(fx[0].duration, 'encounter');
    }
  });

  it('rule 1: a FEATURE\'s skill bonus is standing, not an encounter clock — it still fails loud here', () => {
    const text = 'You gain a +5 power bonus to Insight checks and Perception checks.';
    assert.deepEqual(mods(text, 'trait'), []);
    assert.deepEqual(notes(text, 'trait'), [text.replace(/\.$/, '')]);
    // …and the standing reader is the one that owns it.
    assert.deepEqual((standing(text) ?? []).map(m => m.skill), ['Insight', 'Perception']);
  });

  it('rule 1: a bonus whose object is NOT a skill keeps its old verdict (no invented clock)', () => {
    assert.deepEqual(mods('You gain a +2 power bonus to attack rolls.'), []);
    assert.deepEqual(notes('You gain a +2 power bonus to attack rolls.'), ['You gain a +2 power bonus to attack rolls']);
  });

  it('rule 2: the purpose a skill bonus names is a manual toggle, never a dropped tail (Daunting Agility)', () => {
    const fx = mods('You gain a +10 bonus to Athletics checks to jump.');
    assert.equal(fx.length, 1);
    assert.equal(fx[0].modifier.skill, 'Athletics');
    assert.deepEqual(fx[0].modifier.predicate, { kind: 'manual', label: 'to jump' });
    assert.deepEqual(notes('You gain a +10 bonus to Athletics checks to jump.'), []);
  });

  it('rule 2: Thief of Names\' long purpose rides the same toggle', () => {
    const fx = mods('You gain a +5 power bonus to Bluff checks to convince others that you are the creature.');
    assert.equal(fx.length, 1);
    assert.deepEqual(fx[0].modifier.predicate, { kind: 'manual', label: 'to convince others that you are the creature' });
  });

  it('rule 3: "any monster knowledge skill check" is a toggled skill bonus (Mnemonic Staff)', () => {
    for (const text of ['You gain a +2 item bonus to any monster knowledge skill check.', 'You gain a +2 item bonus to monster knowledge checks.']) {
      const ms = standing(text);
      assert.ok(ms && ms.length === 1, text);
      assert.equal(ms[0].applies, 'skill');
      assert.equal(ms[0].type, 'item');
      assert.equal(ms[0].value, 2);
      assert.deepEqual(ms[0].predicate, { kind: 'manual', label: 'monster knowledge checks' });
    }
  });

  it('rule 4: a comma-separated skill list takes its "equal to your Wisdom modifier" value (Panther Ancestors)', () => {
    const text = 'You gain a bonus to Acrobatics, Athletics, and Stealth checks equal to your Wisdom modifier.';
    assert.equal(substituteAbilityCounts(text, ABIL, 3), 'You gain a +3 bonus to Acrobatics, Athletics, and Stealth checks.');
    const ms = standing(text);
    assert.ok(ms);
    assert.deepEqual(ms.map(m => m.skill), ['Acrobatics', 'Athletics', 'Stealth']);
    for (const m of ms) { assert.equal(m.applies, 'skill'); assert.equal(m.value, 3); }
  });

  it('rule 4: the general "equal to" rule still owns a one-word object (damage rolls)', () => {
    assert.equal(substituteAbilityCounts('You gain a bonus to damage rolls equal to your Constitution modifier.', ABIL, 3),
      'You gain a +2 bonus to damage rolls.');
  });

  it('rule 5: the Oxford joiner keeps the last skill of the list (Beguiling Tongue)', () => {
    const fx = mods('You gain a +5 power bonus to your next Bluff, Diplomacy, or Intimidate check.');
    assert.deepEqual(fx.map(e => e.modifier.skill), ['Bluff', 'Diplomacy', 'Intimidate']);
    for (const e of fx) { assert.equal(e.duration, 'encounter'); assert.equal(e.oneUse, true); }
    assert.deepEqual(notes('You gain a +5 power bonus to your next Bluff, Diplomacy, or Intimidate check.'), []);
  });

  it('rule 5: "Stealth and Perception checks" (the word once, at the end) is still two modifiers', () => {
    const fx = mods('You gain a +5 power bonus to Stealth and Perception checks.');
    assert.deepEqual(fx.map(e => e.modifier.skill), ['Stealth', 'Perception']);
  });

  it('a printed clock still beats the encounter default', () => {
    const fx = mods('You gain a +5 power bonus to Perception checks until the end of your next turn.');
    assert.equal(fx.length, 1);
    assert.equal(fx[0].duration, 'eont');
  });
});
