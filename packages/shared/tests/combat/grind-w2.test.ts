/**
 * GRIND wave 2 — `misc.trigger`: the trigger heads the engine's `TriggerWhen` vocabulary ALREADY covers
 * (GRIND.md; the ranking in coverage/grind-last.md puts the family third at 1,309 elements, of which 1,462 notes
 * begin "trigger not understood:" — 1,323 distinct heads, so the wave is spellings, not one cluster).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs` and the fresh note dump
 * (`scripts/qa-tmp/w2-notes.json`): Mind-Sundering Attack, Storm Dance Attack, Deadly Sidestep, Answer with Steel,
 * Oracular Maneuver, Admonition of Oghma, Sovereign Justice, Crown of Winter, Dauntless Presence, Shared Momentum,
 * Antagonistic Transposition, Ruining Prayer, Dreaming Manifestation.
 *
 * Nine rules, one row each:
 *   1. "An adjacent enemy marked by you moves without shifting" → `markedEnemyMoves` (adjacent, marked by me).
 *   2. A phrase between the verb and its destination ("moves DURING ITS TURN to a square adjacent to you").
 *   3. "An enemy ends its turn within 5 squares of you" → `endOfTurn` scoped by side and range.
 *   4. The active voice: "An enemy damages you" → `takesDamage`.
 *   5. A POSITIONAL tail on a healing surge ("while adjacent to you") is a filter, not an unread moment.
 *   6. Another creature's completed move with no destination ("An ally within 5 squares of you moves or shifts").
 *   7. "…that has the force or the radiant keyword" — the article repeated in the alternation.
 *   8. A "…keyword" clause no longer returns early: the usage / class before it is kept.
 *   9. "…that is an area or a close attack", "…that is an area burst" → the attack kind the event carries.
 * And the two fences the rules must not cross: a keyword named by BOTH the head and the clause is an AND the
 * filter cannot express (fail loud), and a tail the filter cannot carry ("within the zone") still fails loud.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText, powerUseFilterFrom } from '../../src/combat/triggerText.js';

const head = (text: string) => parseTriggerText(text);
const useFilter = (object: string) => powerUseFilterFrom(`uses ${object}`);

describe('GRIND w2 — misc.trigger, the heads the engine already has an event for', () => {
  it('rule 1: "an adjacent enemy marked by you moves without shifting" is markedEnemyMoves (Mind-Sundering Attack)', () => {
    const t = head('An adjacent enemy marked by you moves without shifting on its turn');
    assert.ok(t, 'the head must read');
    assert.equal(t.when, 'markedEnemyMoves');
    assert.equal(t.who, 'enemy');
    assert.equal(t.filter?.adjacent, true);
    assert.equal(t.filter?.onlyIfMarkedByMe, true);
    // Without "on its turn" it is the same trigger (Storm Dance Attack, Relentless Strike Attack).
    assert.equal(head('An adjacent enemy marked by you moves without shifting')?.when, 'markedEnemyMoves');
    // A SHIFT has its own event and must not be swallowed by this one.
    // pass69 team GAP-1 (corrected, with the fix): a shift by an enemy MARKED BY YOU is `markedEnemyShifts`,
    // which keeps the mark; reading it as the bare `enemyShiftsFrom` dropped the mark condition, so a Fighter's
    // rider answered any adjacent enemy's shift and burned its one immediate action of the round for nothing.
    assert.equal(head('An enemy marked by you shifts while adjacent to you')?.when, 'markedEnemyShifts');
    assert.equal(head('An adjacent enemy shifts')?.when, 'enemyShiftsFrom', 'an UNMARKED shift is unchanged');
  });

  it('rule 2: a phrase between the verb and the destination keeps the adjacency head (Deadly Sidestep)', () => {
    const t = head('An enemy moves during its turn to a square adjacent to you');
    assert.ok(t);
    assert.equal(t.when, 'enemyMovesAdjacent');
    assert.equal(t.who, 'enemy');
  });

  it('rule 3: "an enemy ends its turn within 5 squares of you" is endOfTurn with a range (Oracular Maneuver)', () => {
    const t = head('An enemy ends its turn within 5 squares of you.');
    assert.ok(t);
    assert.equal(t.when, 'endOfTurn');
    assert.equal(t.who, 'enemy');
    assert.equal(t.filter?.range, 5);
    // 0.8.330 (Conflicted Emotions augment 4): the adjacency spelling is the same end of TURN — it had kept an end-of-MOVE event.
    assert.equal(head('An enemy ends its turn adjacent to you')?.when, 'endOfTurn');
    // A tail the filter cannot carry still fails loud (Shrieking Wind Attack).
    assert.equal(head('An enemy ends its turn within the zone.'), null);
  });

  it('rule 4: "an enemy damages you" is takesDamage (Sovereign Justice, Crown of Winter)', () => {
    const t = head('An enemy damages you.');
    assert.ok(t);
    assert.equal(t.when, 'takesDamage');
    assert.equal(t.who, 'self');
    // An ally damaging a THIRD creature is not this event and still fails loud (Scorpion Strike).
    assert.equal(head('An ally damages a creature adjacent to you'), null);
  });

  it('rule 5: a positional tail on a spent surge is a filter (Dauntless Presence)', () => {
    const t = head('When an ally spends a healing surge while adjacent to you');
    assert.ok(t);
    assert.equal(t.when, 'spentHealingSurge');
    assert.equal(t.who, 'ally');
    assert.equal(t.filter?.adjacent, true);
    assert.equal(head('When an ally spends a healing surge while within 5 squares of you')?.filter?.range, 5);
    // A tail that narrows the MOMENT still fails loud (Kord's Relentlessness).
    assert.equal(head('You spend a healing surge while prone.'), null);
  });

  it('rule 6: another creature\'s completed move with no destination is `moved` (Shared Momentum)', () => {
    const t = head('An ally within 5 squares of you moves or shifts');
    assert.ok(t);
    assert.equal(t.when, 'moved');
    assert.equal(t.who, 'ally');
    assert.equal(t.filter?.range, 5);
    // A head that NAMES a destination keeps its adjacency event.
    assert.equal(head('An enemy moves to a square adjacent to you')?.when, 'enemyMovesAdjacent');
  });

  it('rule 7: the article repeated in a keyword alternation no longer stops the list', () => {
    assert.deepEqual(useFilter('a power that has the fire or the cold keyword')?.keyword, ['fire', 'cold']);
    assert.deepEqual(useFilter('a power that has the force or the radiant keyword')?.keyword, ['force', 'radiant']);
    // An unknown word in the list still fails loud rather than compiling a keyword nothing carries.
    assert.equal(useFilter('a power that has the fire or the wibble keyword'), null);
  });

  it('rule 8: a keyword clause keeps the usage and the class before it', () => {
    assert.deepEqual(useFilter('an encounter attack power with the fire keyword'), { keyword: ['fire'], usage: ['encounter'] });
    assert.deepEqual(useFilter('a wizard power that has the fire keyword'), { keyword: ['fire'], powerClass: ['wizard'] });
    // The clause alone is still just the keyword.
    assert.deepEqual(useFilter('a power that has the fire keyword'), { keyword: ['fire'] });
    // The article repeated in the USAGE alternation is a joiner too (Radiant Blessing): the usage and the keyword are
    // different filter fields, so the engine ANDs them — the head is read whole, not reduced to its keyword.
    assert.deepEqual(useFilter('an encounter or a daily attack power that has the radiant keyword'),
      { keyword: ['radiant'], usage: ['encounter', 'daily'] });
    // A keyword named by BOTH the head and the clause is an AND the filter's OR list cannot express: fail loud
    // rather than fire on every divine power (Level 10 Corellon Domain Feature).
    // 0.8.351 (B-RULES2, Templar's Mastery): the head's keyword AND the clause's are now both read — `keywordAll` carries the
    // head's (every one must be present), `keyword` the clause's OR list — so the Level 10 Corellon Domain Feature fires only
    // on a divine power with force or radiant, never on every divine power.
    assert.deepEqual(useFilter('a divine encounter attack power that has the force or the radiant keyword'),
      { keyword: ['force', 'radiant'], keywordAll: ['divine'], usage: ['encounter'] });
  });

  it('rule 9: "that is an area or a close attack" is the attack kind the event carries', () => {
    const a = useFilter('an arcane power that is an area or a close attack');
    assert.deepEqual(a?.attackKind, ['close', 'area']);
    assert.deepEqual(a?.keyword, ['arcane']);
    assert.deepEqual(useFilter('any invoker power that is a close attack'), { attackKind: ['close'], powerClass: ['invoker'] });
    assert.deepEqual(useFilter('a psionic attack power that is an area burst'), { attackKind: ['area'], keyword: ['psionic'] });
    // The whole head reads as `usedPower` (Antagonistic Transposition).
    const t = head('When you use an arcane power that is an area or a close attack');
    assert.equal(t?.when, 'usedPower');
    assert.equal(t?.who, 'self');
  });

  it('the heads the family already read are unchanged', () => {
    assert.deepEqual(useFilter('a warlock daily attack power'), { powerClass: ['warlock'], usage: ['daily'] });
    assert.deepEqual(useFilter('the healing word power'), { powerName: ['healing word'] });
    assert.deepEqual(useFilter('an arcane attack power'), { keyword: ['arcane'] });
    // A wield the filter cannot carry still fails loud (Bludgeoning Staff, Staff Strike).
    assert.equal(useFilter('power strike with a staff'), null);
    // An engine action is not a power the bar knows (Watchful Redoubt, Improved Bull Rush).
    assert.equal(useFilter('the total defense action'), null);
    assert.equal(useFilter('a power associated with this feat'), null);
  });
});
