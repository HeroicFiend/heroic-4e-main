/**
 * GRIND wave 4 — `heal.special`: the AMOUNT of a heal, and the level tier that says it again (GRIND.md; the
 * ranking in coverage/grind-last.md — the family is 527 elements / 586 notes, ninth compendium-wide, and the
 * temporary-hit-point spellings are its largest cluster).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and the family scans
 * `scripts/qa-tmp/w4-scan.mjs` / `w4-scan2.mjs`: Vigorous Strike, Body of Solid Oak, Entropy Strike, Immortal
 * Endurance, Relentless Surge, Minor Resurgence, Healing Word, Ardent Surge, Sellsword's Ploy, Warforged
 * Resolve, Energy Conversion, Primal Lion, Hardened Spirit, Peaceful Action, Ironstar Stance.
 *
 * Nothing new is asked of the engine. Every rule is an amount the `heal` effect already carries (`amount`,
 * `dice`, `tempHp`, `ability`, `asTempHp`), said in a spelling the reader did not have — four of the six are
 * the SUBSTITUTION PASS's own output ("3 + one-half your level" is resolved to "9" before the grammar runs,
 * and "equal to 9" had no branch), and one is the level-scaling pass throwing a sentence away.
 *
 * Six rules, one row each:
 *   1. A level tier that is ONLY an amount and the thing it counts ("Level 6: 2d6 additional hit points")
 *      upgrades that number in the base; taken whole it replaced the base and lost the verb.
 *   2. "equal to <bare number>" is the amount (Sellsword's Ploy, Warforged Resolve, Death Is the Source).
 *   3. "equal" with the "to" missing (Energy Conversion).
 *   4. A stray possessive before the count: "equal to your 5 + your Constitution modifier" (Primal Lion).
 *   5. The fraction written as a figure: "equal to 1/2 your level" (Hardened Spirit).
 *   6. The amount said BEFORE the noun: "You gain 5 + your Constitution modifier temporary hit points"
 *      (Relentless Surge), "that ally gains 1d6 + your Charisma modifier temporary hit points" (Peaceful Action).
 * And the fence: "cannot regain hit points OR GAIN TEMPORARY HIT POINTS" still fails loud on its second half —
 * `noHealing` deliberately leaves temporary hit points alone (engine/effects.ts:806, "RC: temp hp are not
 * healing"), so swallowing that tail would be a false claim, not a read.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, applyLevelScaling, type EffectTextCtx } from '../../src/combat/effectText.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

describe('GRIND w4 — heal.special: the amount, and the tier that restates it', () => {
  it('rule 1: a tier that is only an amount upgrades the base\'s number (Healing Word, Minor Resurgence)', () => {
    // Healing Word / Ardent Surge / Skald's Aura: above level 5 the whole Effect had been REPLACED by the
    // bare tier, so the surge spend and the verb were gone and the power healed nothing.
    const hw = 'The target can spend a healing surge and regain 1d6 additional hit points. Level 6: 2d6 additional hit points. Level 11: 3d6 additional hit points.';
    assert.equal(applyLevelScaling(hw, 12), 'The target can spend a healing surge and regain 3d6 additional hit points.');
    assert.equal(applyLevelScaling(hw, 3), 'The target can spend a healing surge and regain 1d6 additional hit points.');
    // Minor Resurgence / Shroud of Shadow / Vice's Reward: the same tier over a flat count.
    assert.equal(applyLevelScaling('You gain 5 temporary hit points. Level 11: 10 temporary hit points. Level 21: 15 temporary hit points.', 12),
      'You gain 10 temporary hit points.');
    assert.deepEqual(parse(applyLevelScaling('You gain 5 temporary hit points. Level 11: 10 temporary hit points.', 12)).effects,
      [{ kind: 'heal', tempHp: 10, who: 'self' }]);
    // A tier that says more than the amount still replaces the base, as it always did.
    assert.equal(applyLevelScaling('You gain 5 temporary hit points and a +2 bonus to AC. Level 11: You gain 10 temporary hit points and a +4 bonus to AC.', 12),
      'You gain 10 temporary hit points and a +4 bonus to AC.');
    // And a damage tier is untouched by the new branch — the damage head still gets there first.
    assert.equal(applyLevelScaling('1[W] + Strength modifier damage. Level 21: 2[W] + Strength modifier damage.', 22),
      '2[W] + Strength modifier damage.');
  });

  it('rule 2: "equal to <bare number>" is the amount (Sellsword\'s Ploy, Warforged Resolve)', () => {
    // What the reader actually meets: `substituteAbilityCounts` has already resolved "3 + one-half your level".
    const out = parse('You gain temporary hit points equal to 9.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'heal', asTempHp: true, amount: 9, who: 'self' }]);
    // The same branch for real hit points (Warforged Resolve's second sentence).
    assert.deepEqual(parse('The target regains hit points equal to 12.').effects,
      [{ kind: 'heal', amount: 12, who: 'target' }]);
    // The who grammar carries the recipient it always did (Seize the Day, Zealous Action).
    assert.deepEqual(parse('Each ally within 5 squares of you gains temporary hit points equal to 10.').effects,
      [{ kind: 'heal', asTempHp: true, amount: 10, who: 'eachAllyWithin5' }]);
    // The spellings that already worked are unchanged.
    assert.deepEqual(parse('You gain temporary hit points equal to your healing surge value.').effects,
      [{ kind: 'heal', asTempHp: true, surge: true, noSurgeSpent: true, who: 'self' }]);
    assert.deepEqual(parse('You gain temporary hit points equal to 5 + your Constitution modifier.').effects,
      [{ kind: 'heal', asTempHp: true, amount: 5, ability: 'con', who: 'self' }]);
  });

  it('rule 3: "equal" with the "to" missing is the same amount (Energy Conversion)', () => {
    const out = parse('The ally gains temporary hit points equal 5 + your Wisdom modifier.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'heal', asTempHp: true, amount: 5, ability: 'wis', who: 'ally' }]);
  });

  it('rule 4: a stray possessive before the count (Primal Lion)', () => {
    const out = parse('All allies in the burst gain temporary hit points equal to your 5 + your Constitution modifier.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'heal', asTempHp: true, amount: 5, ability: 'con', who: 'eachAllyInArea' }]);
  });

  it('rule 5: the fraction written as a figure — "1/2 your level" (Hardened Spirit)', () => {
    const out = parse('You gain temporary hit points equal to 1/2 your level + your Constitution modifier.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'heal', asTempHp: true, ability: 'con', level: 0.5, who: 'self' }]);
    // The word spelling reads the same, as it did before.
    assert.deepEqual(parse('You gain temporary hit points equal to one-half your level + your Constitution modifier.').effects,
      [{ kind: 'heal', asTempHp: true, ability: 'con', level: 0.5, who: 'self' }]);
  });

  it('rule 6: the amount said before the noun (Relentless Surge, Peaceful Action)', () => {
    const out = parse('You gain 5 + your Constitution modifier temporary hit points.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'heal', asTempHp: true, amount: 5, ability: 'con', who: 'self' }]);
    // A die in front is the heal's `dice`, landing as temporary hit points.
    assert.deepEqual(parse('That ally gains 1d6 + your Charisma modifier temporary hit points.').effects,
      [{ kind: 'heal', asTempHp: true, dice: '1d6', ability: 'cha', who: 'ally' }]);
    // The plain count keeps the plain `tempHp` shape it has always had.
    assert.deepEqual(parse('You gain 5 temporary hit points.').effects, [{ kind: 'heal', tempHp: 5, who: 'self' }]);
  });

  it('the fence: denying healing is not denying temporary hit points (Entropy Strike, Spirit Swarm)', () => {
    // `noHealing` blocks hit points and leaves temp hp alone by design; the second half has no engine shape,
    // so it stays a loud note rather than a grant of a denial the engine would not enforce.
    const out = parse('The target cannot regain hit points or gain temporary hit points until the end of your next turn.');
    assert.deepEqual(out.effects, [{ kind: 'condition', condition: 'noHealing', duration: 'eont', who: 'target' }]);
    assert.deepEqual(out.notAutomated, ['or gain temporary hit points']);
    // And an amount the sheet alone knows is still a note, not a guess (Immortal Endurance, Sheltering Wings).
    assert.deepEqual(parse('You gain temporary hit points equal to your bloodied value.').effects, []);
    assert.equal(parse('You gain temporary hit points equal to your bloodied value.').notAutomated.length, 1);
  });
});
