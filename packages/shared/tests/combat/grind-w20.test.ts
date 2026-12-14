/**
 * GRIND Wave 20 — `resource.actionEconomy`, the bare-verb cluster.
 *
 * The family's notes are dominated by sentences that hand a creature a SHIFT or a CHARGE with no number on it:
 * "each target can shift as a minor action" (Dramatic Shift), "The target can charge as a free action"
 * (Coordinated Effort), "one ally within 5 squares of you can charge the target as a free action" (Into the
 * Breach!). Both actions have a size the rules already fix — a shift moves one square, a charge is a charge —
 * so the sentence is complete; what the grammar lacked was the spelling. Two gaps were in the way:
 *
 *   1. the move reader only matched a verb carrying a count, a speed, an ability count or a destination, so a
 *      bare "shift" produced nothing at all; and
 *   2. the permission reader (`grantedAction`) demanded at least one character between the verb and "as a
 *      <cost> action", so "can shift as a minor action" never became a permission either.
 *
 * The rows below are the five spellings the rule reads and the four it deliberately refuses. The refusals matter
 * as much as the reads: each is a sentence where the bare verb means something other than "shift now", and
 * reading it would put a move on the card that the text never granted.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseEffectText } from '../../src/combat/effectText.ts';

const EFFECT = { line: 'effect' as const };
const HIT = { line: 'hit' as const };

describe('GRIND w20 — resource.actionEconomy: a shift or a charge said with no number', () => {
  // ── the five spellings the rule reads ────────────────────────────────────

  it('Dramatic Shift: "each target can shift as a minor action" under a leading clock is a minor action granted to the targets, worth one square', () => {
    const r = parseEffectText('Until the end of your next turn, each target can shift as a minor action.', { ...EFFECT, sourceLabel: 'Dramatic Shift' });
    assert.deepEqual(r.effects, [{
      kind: 'grantedAction', action: 'minor', duration: 'eont', who: 'target',
      effects: [{ kind: 'shift', squares: 1, who: 'self' }],
    }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('the permission body a bare verb leaves behind — "you shift" — is the one square a shift means, not nothing', () => {
    const r = parseEffectText('You shift.', { ...EFFECT, sourceLabel: 'w20 body' });
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 1, who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Coordinated Effort: "The target can charge as a free action" is a charge the target makes, the swinger named by `by`', () => {
    const r = parseEffectText('The target can charge as a free action.', { ...EFFECT, sourceLabel: 'Coordinated Effort' });
    assert.deepEqual(r.effects, [{ kind: 'charge', by: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Into the Breach!: "one ally within 5 squares of you can charge the target as a free action" names both the swinger and what it charges', () => {
    const r = parseEffectText('One ally within 5 squares of you can charge the target as a free action.', { ...HIT, sourceLabel: 'Into the Breach!' });
    assert.deepEqual(r.effects, [{ kind: 'charge', who: 'target', by: 'oneAllyWithin5' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Charging Rampage / Beastly Action: "you can charge as a free action" with nothing after it is the actor\'s own charge — no `by`, no `who`', () => {
    const r = parseEffectText('You can charge as a free action.', { ...EFFECT, sourceLabel: 'Beastly Action' });
    assert.deepEqual(r.effects, [{ kind: 'charge' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  // ── the four the rule refuses, and why ───────────────────────────────────

  it('Action Shift / Escaping Action: a TRAILING clock makes the same words a standing permission, so they stay noted rather than becoming a shift taken at once', () => {
    const r = parseEffectText('You can shift as a minor action until the end of the encounter.', { ...EFFECT, sourceLabel: 'Action Shift' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You can shift as a minor action until the end of the encounter']);
  });

  it('Mindlink Strike: a subject naming TWO creatures has no single `who`, so the shift is reported whole instead of being handed to one of them', () => {
    const r = parseEffectText('You and the ally can each shift as a free action.', { ...HIT, sourceLabel: 'Mindlink Strike' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You and the ally can each shift as a free action']);
  });

  it('a REFUSAL is not a permission: "The target cannot shift" grants nothing', () => {
    const r = parseEffectText('The target cannot shift.', { ...HIT, sourceLabel: 'w20 refusal' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['The target cannot shift']);
  });

  it('Charging Rampage: a condition trailing the cost is not honoured by a bare charge, so the sentence stays noted', () => {
    const r = parseEffectText('You can charge as a free action, instead of making a melee basic attack as a result of Rampage.', { ...EFFECT, sourceLabel: 'Charging Rampage' });
    assert.equal(r.effects.filter(e => e.kind === 'charge').length, 0);
    assert.ok(r.notAutomated.length > 0);
  });

  // ── the counted forms the wave must not have disturbed ───────────────────

  it('a counted shift still reads its own number — the bare rule never overwrites one', () => {
    const r = parseEffectText('You shift 3 squares.', { ...EFFECT, sourceLabel: 'w20 counted' });
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 3, who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('a shift measured by a speed is untouched by the bare rule', () => {
    const r = parseEffectText('The target shifts its speed.', { ...EFFECT, sourceLabel: 'w20 speed' });
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 'speed', who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });
});
