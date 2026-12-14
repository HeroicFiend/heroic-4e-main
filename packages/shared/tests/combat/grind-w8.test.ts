/**
 * GRIND wave 8 — `move.forcedSpecial`: the DISTANCE of a forced move written as an expression, and the
 * DESTINATION written instead of a distance (GRIND.md; the ranking in coverage/grind-last.md — the family is
 * 195 elements / 213 notes, thirtieth compendium-wide, and like every family this deep in the tail it is FLAT:
 * no single spelling reaches four elements). A new tool, `scripts/qa-tmp/w8-scan.mjs`, buckets every SOLO note
 * (the element's only note) by CONCEPT across powers and features/feats at once and ranks the concepts by how
 * many elements one rule-set would finish; push/pull/slide came back with 125.
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and a second new tool, `w8-text.mjs`,
 * which prints a card's lines without compiling them: Turn Undead, Clear the Slate, Come and Get It, Gash and
 * Goad, Clever Maneuver — and then Casting Ripples, Smite Undead, Thunderous Word, Warrior's Urging, Culling
 * Out, Single Combat Assault, Scorpion's Claw Strike, Surround Foe, Far Step Arrow, Fury of Arvandor,
 * Eager Pursuit.
 *
 * Nothing new is asked of the engine. Every shape here is the `forcedMove` effect the engine has had since S5,
 * with the two fields it already carries — `squares`/`ability` for the distance and `destination` for where the
 * movement must finish. What the grammar lacked was the corpus's other spellings of both. The cost of that was
 * not cosmetic: Turn Undead, a cleric's level-1 channel divinity, pushed nobody; Come and Get It, the fighter
 * daily whose whole point is dragging a room of enemies into reach, pulled them a distance with nowhere to land.
 *
 * Ten rules, one row each:
 *   1. "a number of squares UP TO 3 + your Charisma modifier" is the same distance as "equal to".
 *   2. "a number squares equal to 3 + your Wisdom modifier" — the corpus drops the "of".
 *   3. A DESTINATION may stand in for the distance on a forced move, as it already does on a shift; read in a
 *      second pass so a counted push does not lose its count to its own object phrase.
 *   4. The named square is read before the bare "adjacent to", so an "adjacent to" inside the OBJECT phrase does
 *      not end the object early.
 *   5. "…but only if it can end the pull adjacent to you" is the pull's destination, not an unreadable fence.
 *   6. The destination fence carries its own SUBJECT when `splitClauses` gives it a clause of its own.
 *   7. The same duty written of a FORCED move — "the target must end the slide adjacent to you".
 *   8. A fence-only clause makes no effect of its own and is still READ, not reported as a clause that made
 *      nothing.
 *   9. The move a fence belongs to may be NESTED inside a triggered effect (Eager Pursuit).
 *  10. "an" and "another" are articles — "to another space adjacent to it", "to an unoccupied square adjacent
 *      to the triggering enemy" — and "any of your allies" is the quantifier the corpus writes beside "one of".
 * And the fences: a forced move with neither a distance nor a destination is still not a move, and a
 * destination the grammar cannot name still fails loud.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

const feature = (name: string, text: string) => compileFeature(
  { id: 'x', name, kind: 'classFeature', text, hasBuilderRules: false, level: 16 },
  { level: 16, abilities: { str: 20, con: 18, dex: 16, int: 14, wis: 16, cha: 14 }, className: null },
).lines[0];

describe('GRIND w8 — move.forcedSpecial: the distance as an expression, the destination as the distance', () => {
  it('rule 1: "a number of squares UP TO N + your <ability> modifier" is a distance (Turn Undead, Smite Undead)', () => {
    const r = parse('You push the target a number of squares up to 3 + your Charisma modifier.');
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'push', squares: 3, ability: 'cha', who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
    // The spelling that already read is unchanged.
    assert.deepEqual(parse('You push the target a number of squares equal to 3 + your Charisma modifier.').effects,
      [{ kind: 'forcedMove', move: 'push', squares: 3, ability: 'cha', who: 'target' }]);
    // And with no flat part: Casting Ripples' allies move by the modifier alone.
    assert.deepEqual(parse('Push willing allies in the burst a number of squares up to your Charisma modifier.').effects,
      [{ kind: 'forcedMove', move: 'push', squares: 0, ability: 'cha', who: 'eachAllyInArea' }]);
  });

  it('rule 2: "a number squares equal to N + your <ability> modifier" — the corpus drops the "of" (Clear the Slate)', () => {
    const r = parse('You slide the target a number squares equal to 3 + your Wisdom modifier.');
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'slide', squares: 3, ability: 'wis', who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 3: a DESTINATION stands in for the distance on a forced move (Gash and Goad, Single Combat Assault)', () => {
    const r = parse('You pull the target adjacent to you.');
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
    // Culling Out: the actor's own shift and the pull are two movements, each with its own distance.
    // 0.8.309: and in the order the card PRINTS them. The forced-move reader sits above the shift's in
    // effectText.ts, so this compiled pull-first and the pull's "adjacent to you" was measured from the square
    // the hero had not left yet. Two moves in one clause are now ordered by their printed verbs.
    assert.deepEqual(parse('You shift a number of squares equal to your Wisdom modifier and pull the target adjacent to you.').effects,
      [{ kind: 'shift', squares: 0, ability: 'wis', who: 'self' },
       { kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' }]);
  });

  it('rule 3 (the order that makes it safe): a COUNTED push keeps its count when its object phrase says "adjacent to"', () => {
    // Read destination-first, the lazy object would stop at "each enemy" and the 3 squares would be lost — the
    // bug S7 recorded on Howling Gust, in the forced-movement reader this time.
    assert.deepEqual(parse('You push each enemy adjacent to you 3 squares.').effects,
      [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'eachAdjacentEnemy' }]);
    assert.deepEqual(parse('You push each enemy adjacent to you 3 squares.').notAutomated, []);
  });

  it('rule 4: the NAMED square is read before the bare "adjacent to" (Scorpion\'s Claw Strike, Surround Foe)', () => {
    const r = parse('You slide one ally adjacent to the target up to 5 squares to another square adjacent to the target.');
    // pass69 finding 5 (who-selector corrected, not the destination this test is about): "one ally ADJACENT TO
    // THE TARGET" is now read with its printed anchor — one ally within 1 square of the target — instead of the
    // generic single-ally selector, which enforced no adjacency at all.
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'slide', squares: 5, destination: 'adjacentToTarget', who: 'oneAllyWithin1OfTarget' }]);
    assert.deepEqual(r.notAutomated, []);
    // With no count at all, the object still reaches past its own "adjacent to".
    assert.deepEqual(parse('You slide an ally who is adjacent to the target to another space adjacent to it.').notAutomated, []);
  });

  it('rule 5: "…but only if it can end the pull adjacent to you" is the destination (Come and Get It)', () => {
    const r = parse('You pull the target up to 2 squares, but only if it can end the pull adjacent to you.');
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'pull', squares: 2, who: 'target', destination: 'adjacentToSelf' }]);
    assert.deepEqual(r.notAutomated, []);
    // The same fence naming an ally's square instead of yours.
    assert.deepEqual(parse('You slide the target 2 squares, but only if it can end the slide adjacent to an ally.').effects,
      [{ kind: 'forcedMove', move: 'slide', squares: 2, who: 'target', destination: 'adjacentToAlly' }]);
  });

  it('rule 6: the fence carries its own SUBJECT once ", and " has made it a clause', () => {
    const r = parse('You shift 3 squares, and you must not end the shift adjacent to any enemy.');
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 3, who: 'self', destination: 'notAdjacentToEnemies' }]);
    assert.deepEqual(r.notAutomated, []);
    // The subjectless spelling that already read is unchanged.
    assert.deepEqual(parse('You shift 3 squares and must not end the shift adjacent to any enemy.').effects,
      [{ kind: 'shift', squares: 3, destination: 'notAdjacentToEnemies', who: 'self' }]);
  });

  it('rule 7: the duty is written of a FORCED move too — "the target must end the slide adjacent to you"', () => {
    const r = parse('You slide the target 3 squares, and the target must end the slide adjacent to you.');
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'slide', squares: 3, who: 'target', destination: 'adjacentToSelf' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 8: a fence-only clause makes no effect of its own and is READ, not reported as a clause that made nothing', () => {
    // "You must end the teleport IN A SQUARE adjacent to an ally" — its own sentence, so the residue rule at the
    // tail of the clause grammar ("made === 0") had reported the whole fence unread.
    const r = parse('You teleport 5 squares. You must end the teleport in a square adjacent to an ally.');
    assert.deepEqual(r.effects, [{ kind: 'teleport', squares: 5, who: 'self', destination: 'adjacentToAlly' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 9: the move a fence belongs to may be NESTED inside a triggered effect (Eager Pursuit)', () => {
    const r = parse('The first time the target moves during its next turn, you can shift a number of squares equal to your Wisdom modifier as an immediate reaction. You must end the shift closer to the target than you were when you began the shift.');
    assert.deepEqual(r.notAutomated, []);
    const t = r.effects.find(e => e.kind === 'grantTrigger');
    assert.ok(t && t.kind === 'grantTrigger');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'shift', optional: true, squares: 0, ability: 'wis', who: 'self', destination: 'towardTarget' }]);
  });

  it('rule 10: "an"/"another" are articles, and "any of your allies" is the corpus\'s other quantifier', () => {
    // Far Step Arrow / Fury of Arvandor: "to AN UNOCCUPIED SQUARE adjacent to the triggering enemy".
    assert.deepEqual(parse('You teleport to an unoccupied square adjacent to the triggering enemy.').effects,
      [{ kind: 'teleport', squares: 'any', destination: 'adjacentToTriggering', who: 'self' }]);
    // Clever Maneuver: the slide's landing measured against "any of your allies".
    const r = parse('You slide the target 3 squares. If the target ends the slide adjacent to any of your allies, one of your allies adjacent to it can make a melee basic attack against it as a free action.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects[1], {
      kind: 'when',
      predicate: { kind: 'ally.adjacentTo', who: 'target' },
      then: [{ kind: 'usePower', power: '$mba', who: 'target', by: 'ally' }],
    });
  });

  it('rule 11 (the residual\'s honesty): "can choose an ENEMY" is a pick made in a delve, not builder-side text', () => {
    // Uncovered by rule 3: with the slide no longer blanking the sentence before it, Level 16 Improved Star Pact
    // Boon's note reached `families.ts` — and the bare "can choose" of rule 2 claimed it as text resolved before
    // the delve begins. A creature or a square is the encounter's pick; the builder's names a weapon or a skill.
    const boon = feature('Level 16 Improved Star Pact Boon', 'When you use your dire fate power, you can choose an enemy within 2 squares of you and slide that enemy 1 square.');
    assert.equal(boon.verdict, 'noted');
    assert.equal(boon.family, 'attack.targetingRule');
    // The builder's own pick is untouched.
    const builder = feature('Weapon Focus', 'When you take this feat, you can choose a weapon group.');
    assert.equal(builder.verdict, 'noPlayEffect');
    assert.equal(builder.family, 'none.builderSide');
  });

  it('the fences: a forced move with neither distance nor destination is not a move, and a square the grammar cannot name still fails loud', () => {
    // "You can pull the target" alone has no distance and no landing square — nothing to apply.
    const bare = parse('You pull the target.');
    assert.deepEqual(bare.effects, []);
    assert.ok(bare.notAutomated.length > 0);
    // Cacophonous Shout: "the nearest unoccupied square outside the blast" is a destination `MoveDestination`
    // has no name for; the push is not invented from the count alone with a wrong landing square.
    const outside = parse('You push the target to the nearest unoccupied square outside the blast.');
    assert.deepEqual(outside.effects, []);
    assert.ok(outside.notAutomated.length > 0);
  });
});
