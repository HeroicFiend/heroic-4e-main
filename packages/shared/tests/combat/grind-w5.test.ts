/**
 * GRIND wave 5 — `damage.vulnerableResist`: the AMOUNT of a resistance, and the sentences that say it again
 * (GRIND.md; the ranking in coverage/grind-last.md — the family is 540 elements / 618 notes, eighth
 * compendium-wide, and every shape below is one of its bare "resist N <type>" leftovers).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and the family scans
 * `scripts/qa-tmp/w5-scan.mjs` / `w5-tiers.mjs`: Stone's Resolve, My Mind Is My Own, Path of Winter, Stone's
 * Endurance, Battle Resilience, Healing Infusion: Shielding Elixir, Elemental Shift, Steeled Against It, Life
 * and Light, Sarifal's Blessing, Blessing of Battle, Unraveling Action, Endangering Outrage, Alien Perspective,
 * Psychic Resilience, Shadow Investiture, Word of Anathema, Versatile Resistance, Angelic Nature.
 *
 * Nothing new is asked of the engine. Every rule is the `resist` / `vulnerable` effect the engine already
 * applies (`value`, `type`, `ability` × `abilityFactor`, `duration`, `who` — engine/effects.ts:2530), in a
 * spelling the reader did not have. Three of the six are the LEVEL-SCALING pass's own output: a tier whose noun
 * comes before its number was taken whole, so the card's subject, type and clock were thrown away.
 *
 * Six rules, one row each:
 *   1. A tier that is ONLY a resistance said again ("Level 11: Resist 10.") upgrades that number in the base.
 *   2. The same when the tier names the type ("Resist 10 cold.") or the flat half of an ability sum
 *      ("Resist 6 + your Wisdom modifier.").
 *   3. A tier that restates BOTH halves of a card ("The resistance and the vulnerability equal 10.").
 *   4. The amount said in a sentence of its own ("The resistance equals your Constitution modifier.").
 *   5. The type said before the noun ("psychic resistance equal to one-half your level").
 *   6. The ability half between the number and the type ("vulnerable 5 + your Intelligence modifier to all
 *      damage"), and a list item joined by a bare comma ("resist 5 cold, resist 5 fire, and resist 5 thunder").
 * And the fences: a resistance whose object is a type CHOSEN at the table ("resistance to that damage type" —
 * Force Bubble, Elemental Resistance) does not fold, because "that" is not a damage type; and a list item with
 * no verb takes the subject of the item before it, never the clause's fallback.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, applyLevelScaling, type EffectTextCtx } from '../../src/combat/effectText.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

describe('GRIND w5 — damage.vulnerableResist: the amount, and the sentence that restates it', () => {
  it('rule 1: a tier that is only "Resist N" upgrades the base (Stone\'s Resolve, Stone\'s Endurance)', () => {
    // Stone's Resolve: above level 10 the whole Effect had been REPLACED by the bare tier, so the target, the
    // "to all damage" and the clock were gone and a paragon cleric's channel divinity granted nothing.
    const sr = 'The target gains resist 5 to all damage until the end of your next turn. Level 11: Resist 10. Level 21: Resist 15.';
    assert.equal(applyLevelScaling(sr, 12), 'The target gains resist 10 to all damage until the end of your next turn.');
    assert.equal(applyLevelScaling(sr, 22), 'The target gains resist 15 to all damage until the end of your next turn.');
    assert.equal(applyLevelScaling(sr, 3), 'The target gains resist 5 to all damage until the end of your next turn.');
    assert.deepEqual(parse(applyLevelScaling(sr, 12)).effects,
      [{ kind: 'resist', value: 10, type: 'all', duration: 'eont', who: 'target' }]);
    // Stone's Endurance says the object again in the tier; it upgrades the same number.
    assert.equal(applyLevelScaling('You gain resist 5 to all damage until the end of your next turn. Level 11: Resist 10 to all damage.', 12),
      'You gain resist 10 to all damage until the end of your next turn.');
  });

  it('rule 2: a tier that names the type, or the flat half of a sum (Path of Winter, Battle Resilience)', () => {
    assert.equal(applyLevelScaling('Each target gains resist 5 cold until the end of your next turn. Level 11: Resist 10 cold. Level 21: Resist 15 cold.', 12),
      'Each target gains resist 10 cold until the end of your next turn.');
    assert.deepEqual(parse(applyLevelScaling('You gain resist 5 psychic until the end of your next turn. Level 11: Resist 10 psychic.', 12)).effects,
      [{ kind: 'resist', value: 10, type: 'psychic', duration: 'eont', who: 'self' }]);
    // Battle Resilience: "Resist 6 + your Wisdom modifier" restates the FLAT half; the ability half stays.
    const br = 'Until the end of your next turn, you gain resistance to all damage equal to 3 + your Wisdom modifier. Level 11: Resist 6 + your Wisdom modifier. Level 21: Resist 9 + your Wisdom modifier.';
    assert.equal(applyLevelScaling(br, 12), 'Until the end of your next turn, you gain resistance to all damage equal to 6 + your Wisdom modifier.');
    assert.deepEqual(parse(applyLevelScaling(br, 12)).effects,
      [{ kind: 'resist', value: 6, type: 'all', ability: 'wis', duration: 'eont', who: 'self' }]);
  });

  it('rule 3: a tier that restates both halves (Life and Light, Sarifal\'s Blessing)', () => {
    const ll = 'Until the end of your next turn, you and each ally in the burst gain resist 5 necrotic, and each enemy in the burst gain vulnerable 5 radiant. Level 11: The resistance and the vulnerability equal 10.';
    assert.equal(applyLevelScaling(ll, 12),
      'Until the end of your next turn, you and each ally in the burst gain resist 10 necrotic, and each enemy in the burst gain vulnerable 10 radiant.');
    assert.equal(applyLevelScaling('You and your allies gain resist 5 to the chosen damage type. Any enemy in the aura has vulnerable 5 to your attacks. Level 11: The resistance and vulnerability increase to 10.', 12),
      'You and your allies gain resist 10 to the chosen damage type. Any enemy in the aura has vulnerable 10 to your attacks.');
  });

  it('rule 4: the amount said in a sentence of its own (Blessing of Battle, Unraveling Action)', () => {
    assert.deepEqual(parse('You or one ally within 5 squares of you gains resistance to all damage until the end of your next turn. The resistance equals your Constitution modifier.').effects,
      [{ kind: 'resist', value: 0, type: 'all', ability: 'con', duration: 'eont', who: 'oneAllyOrSelfWithin5' }]);
    assert.deepEqual(parse('Each target has vulnerability to all damage until the end of your next turn. The vulnerability equals your Constitution modifier.').effects,
      [{ kind: 'vulnerable', value: 0, type: 'all', ability: 'con', duration: 'eont', who: 'target' }]);
    // The fence: a type CHOSEN at the table is not a damage type, so nothing folds and both halves fail loud
    // (Force Bubble, Elemental Resistance — the choice, and Force Bubble's "only when the damage is from ranged
    // or area attacks", are engine work: `resist` has no AttackFilter).
    const fb = parse('Until the end of your next turn, each target gains resistance to that damage type. The resistance equals 5 + your Intelligence modifier.');
    assert.deepEqual(fb.effects, []);
    assert.ok(fb.notAutomated.some(n => /resistance equals/i.test(n)));
  });

  it('rule 5: the type said before the noun (Alien Perspective, Shadow Investiture)', () => {
    assert.deepEqual(parse('You gain psychic resistance equal to 6.', { who: 'trait' }).effects,
      [{ kind: 'resist', value: 6, type: 'psychic', duration: 'permanent', who: 'self' }]);
    assert.deepEqual(parse('Until the end of the encounter, each target has necrotic resistance equal to 5 + your Wisdom modifier.').effects,
      [{ kind: 'resist', value: 5, type: 'necrotic', ability: 'wis', duration: 'encounter', who: 'target' }]);
    // Only the "equal to" spelling is rewritten: a sentence that does something else to a resistance still
    // fails loud (the engine has no way to reduce one).
    assert.deepEqual(parse('The target\'s necrotic resistance is reduced by 5 until the end of your turn.').effects, []);
  });

  it('rule 6: the ability half before the type, and a comma-joined list item (Word of Anathema, Versatile Resistance)', () => {
    // pass69 finding 4 (order corrected, not behavior): "The target is WEAKENED and gains vulnerable…" is now
    // split at the bare "and", so the condition lands in the printed order. Same two effects, same values.
    assert.deepEqual(parse('The target is weakened and gains vulnerable 5 + your Intelligence modifier to all damage (save ends both).').effects,
      [{kind:'saveGroup',conditions:[],who:'target',effects:[{ kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' },
        { kind: 'vulnerable', value: 5, type: 'all', ability: 'int', duration: 'saveEnds', who: 'target' }]}]);
    assert.deepEqual(parse('You gain resist 5 cold, resist 5 fire, and resist 5 thunder.', { who: 'trait' }).effects,
      [{ kind: 'resist', value: 5, type: 'cold', duration: 'permanent', who: 'self' },
        { kind: 'resist', value: 5, type: 'fire', duration: 'permanent', who: 'self' },
        { kind: 'resist', value: 5, type: 'thunder', duration: 'permanent', who: 'self' }]);
    // The fence: a list item with no verb keeps the subject of the item before it — an ally's resistance never
    // slides onto the clause's fallback subject.
    assert.deepEqual(parse('One ally within 5 squares of you gains resist 5 fire, resist 5 cold until the end of your next turn.').effects,
      [{ kind: 'resist', value: 5, type: 'fire', duration: 'eont', who: 'oneAllyWithin5' },
        { kind: 'resist', value: 5, type: 'cold', duration: 'eont', who: 'oneAllyWithin5' }]);
  });
});
